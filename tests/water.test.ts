import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { tornWater, vapour } from '../src/rendering/froth';
import { washOn } from '../src/play/flightEffects';
import { Wake } from '../src/rendering/wake';
import { WorldField } from '../src/light/worldField';
import { fallCourse, STEPS } from '../src/world/fallCourse';
import { findShore } from '../src/world/shore';
import { findFalls } from '../src/audio/places';
import { buildFalls, buildSurf, Handover, underFall } from '../src/world/terrainWater';

const path = (points: [number, number][]) => points.map(([x, y]) => new THREE.Vector3(x, y, 0));

describe('course of a waterfall', () => {
  it('leaves the lip slowly, speeds up as far as the air lets it, and reaches the sea', () => {
    const { points, speed, half, seconds, arrives, hits } = fallCourse(path([[0, 201], [6, 200], [7, 150], [8, 80], [9, -20]]), 12);
    expect(points).toHaveLength(STEPS);
    expect(arrives).toBe(true);
    expect(points[STEPS - 1]!.y).toBeCloseTo(0.4, 1);
    expect(speed[0]!).toBeLessThan(5);
    expect(speed[STEPS - 1]!).toBeGreaterThan(20);
    expect(speed[STEPS - 1]!).toBeLessThan(32);
    expect(seconds).toBeGreaterThan(7);
    expect(half[STEPS - 1]!).toBeGreaterThan(half[0]! * 1.3);
    expect(hits).toHaveLength(0);
    for (let i = 1; i < STEPS; i++) expect(points[i]!.y).toBeLessThanOrEqual(points[i - 1]!.y);
  });
  it('strikes a ledge that stands out, slows down there, and never goes into the rock', () => {
    const rock: [number, number][] = [[0, 300], [1, 200], [2, 160], [45, 130], [46, 100], [47, 10]];
    const { points, speed, hits } = fallCourse(path(rock), 12);
    expect(hits).toHaveLength(1);
    const at = Math.round(hits[0]!.at * (STEPS - 1));
    expect(points[at]!.y).toBeGreaterThan(125);
    expect(points[at]!.y).toBeLessThan(162);
    expect(Math.min(...speed.slice(at, at + 5))).toBeLessThan(speed[at - 2]! * 0.8);
    for (const p of points) {
      const i = Math.max(rock.findIndex(([, y]) => y <= p.y), 1), [x0, y0] = rock[i - 1]!, [x1, y1] = rock[i]!;
      expect(p.x).toBeGreaterThan(x0 + ((x1 - x0) * (y0 - p.y)) / (y0 - y1) - 0.5);
    }
  });
  it('breaks into mist in the air when it is too thin for the drop', () => {
    const { much, arrives } = fallCourse(path([[0, 900], [1, 700], [2, 300]]), 8);
    expect(arrives).toBe(false);
    expect(much[STEPS - 1]!).toBeLessThan(0.05);
    expect(much[4]!).toBeGreaterThan(0.6);
  });
});

describe('getting wet', () => {
  it('happens in a fall and in the spray at its foot, not beside it higher up', () => {
    const falls = [fallCourse(path([[0, 201], [6, 200], [7, 150], [8, 80], [9, -20]]), 12)];
    const at = (y: number, off: number) => { const { points } = falls[0]!, p = points.reduce((a, b) => (Math.abs(b.y - y) < Math.abs(a.y - y) ? b : a)); return underFall({ x: p.x, y: p.y, z: p.z + off }, falls); };
    expect(at(100, 0)).toBe(1);
    expect(at(100, 14)).toBe(0);
    expect(at(1, 14)).toBeGreaterThan(0.05);
    expect(at(1, 80)).toBe(0);
  });
  it('dries off again in about twenty seconds', () => {
    const air = new WorldField(), here = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 60; i++) air.drip(here, 1, 1 / 30);
    expect(air.dripping.value.w).toBeGreaterThan(0.95);
    for (let i = 0; i < 300; i++) air.drip(here, 0, 1 / 30);
    expect(air.dripping.value.w).toBeCloseTo(0.5, 1);
    for (let i = 0; i < 330; i++) air.drip(here, 0, 1 / 30);
    expect(air.dripping.value.w).toBe(0);
  });
});

describe('torn water', () => {
  it.each([['water', tornWater], ['vapour', vapour]] as const)('joins up at its edges: %s', (_, make) => {
    const n = 128, data = make(n).image.data as Uint8Array;
    let across = 0, down = 0, inside = 0;
    for (let i = 0; i < n; i++) {
      across += Math.abs(data[i * n * 4]! - data[(i * n + n - 1) * 4]!);
      down += Math.abs(data[i * 4]! - data[((n - 1) * n + i) * 4]!);
      inside += Math.abs(data[(i * n + 60) * 4]! - data[(i * n + 59) * 4]!);
    }
    expect(across).toBeLessThan(inside * 2.5 + n);
    expect(down).toBeLessThan(inside * 2.5 + n);
  });
});

describe('surf', () => {
  it('breaks all along the waterline of a rock', () => {
    const rock = new THREE.InstancedMesh(new THREE.CylinderGeometry(60, 60, 200, 64, 4), new THREE.MeshBasicMaterial(), 1);
    rock.setMatrixAt(0, new THREE.Matrix4().makeTranslation(300, 0, -100));
    const { geometry } = buildSurf(findShore([rock], 256)).object as THREE.Mesh;
    const count = (geometry as THREE.InstancedBufferGeometry).instanceCount;
    expect(count).toBeGreaterThan(40);
    expect(count).toBeLessThan(140);
  });
});

describe('wake', () => {
  it('is struck by the air under a low, fast flight, and by nothing from high up', () => {
    expect(washOn(2, 50)).toBe(1);
    expect(washOn(3, 50)).toBeGreaterThan(washOn(6, 50));
    expect(washOn(6, 50)).toBeGreaterThan(0.2);
    for (const height of [9, 30, 300]) expect(washOn(height, 60)).toBe(0);
    expect(washOn(2, 5)).toBe(0);
  });
  it('remembers where a low flight went, newest first, and ends where it rose', () => {
    const wake = new Wake();
    for (let i = 0; i < 60; i++) wake.stir(i * 1.5, 0, i < 40 ? 0.8 : 0, 10 + i / 30);
    const { places } = wake;
    expect(places[0]!.x).toBeCloseTo(88.5);
    expect(places[0]!.w).toBeLessThan(0.2);
    for (let i = 1; i < places.length; i++) expect(places[i]!.x).toBeLessThanOrEqual(places[i - 1]!.x);
    const struck = places.filter((p) => p.w > 0.5);
    expect(struck.length).toBeGreaterThan(6);
    expect(Math.max(...struck.map((p) => p.x))).toBeLessThan(66);
    wake.clear();
    expect(places.every((p) => p.w === 0)).toBe(true);
  });
});

describe('the foot of a great fall', () => {
  const at = (x: number) => fallCourse([new THREE.Vector3(x, 200, -20), new THREE.Vector3(x, 200, -1), new THREE.Vector3(x, 199, 0), new THREE.Vector3(x, 100, 1), new THREE.Vector3(x, 0, 2)], 12);
  const taken = (h: Handover) => Object.fromEntries(h.rows.value.toArray().map((row, i) => [row, h.shares.value.getComponent(i)]).filter(([, share]) => share! > 0));

  it('is left to the spray near the eye, but only for as many falls as that covers', () => {
    const h = new Handover([at(0), at(60), at(120), at(2000)]);
    h.update(0, new THREE.Vector3(0, 20, 60));
    expect(taken(h)).toEqual({ 0: 1, 1: 1 });
    h.update(0, new THREE.Vector3(0, 20, 600));
    expect(taken(h)).toEqual({});
  });

  it('changes hands little by little in flight', () => {
    const h = new Handover([at(0)]);
    let before = 0, most = 0;
    for (let i = 0; i <= 200; i++) {
      h.update(i / 20, new THREE.Vector3(0, 20, 260 - i * 1.2));
      const now = taken(h)[0] ?? 0;
      most = Math.max(most, Math.abs(now - before));
      before = now;
    }
    expect(before).toBe(1);
    expect(most).toBeLessThan(0.03);
  });
});

describe('small falls', () => {
  it('are drawn as clear water of their own, only from near by, and can still be heard', () => {
    const fall = { width: 1.7, path: [[0, 106, 0], [0.3, 105.5, 0], [0.4, 103, 0], [0.5, 99.6, 0]] as [number, number, number][] };
    const { object, update } = buildFalls([{ fall, at: { position: [0, 0, 0] } }]);
    const [sheets, loose, brook] = object.children as [THREE.Mesh, THREE.Mesh, THREE.Object3D];
    expect(sheets.geometry.index!.count).toBe(0);
    expect((loose.geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(0);
    expect(findFalls(object as never)).toHaveLength(1);
    update(0, new THREE.Vector3(8, 101, 0));
    expect(brook.visible).toBe(true);
    update(0, new THREE.Vector3(900, 101, 0));
    expect(brook.visible).toBe(false);
  });
});

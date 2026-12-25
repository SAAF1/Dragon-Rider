import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { beforeEach, describe, expect, it } from 'vitest';
import { EFFECTS } from '../src/effects';
import { Pool } from '../src/effects/pool';
import { WingWash } from '../src/effects/wash';
import type { FlightState, Vec3 } from '../src/physics/flightModel';
import { CloudField, MAELSTROM, soften } from '../src/rendering/clouds';

const PACE = 40;
const state = (over: Partial<FlightState>) => ({ air: { x: 0, y: 0, z: PACE }, wind: { x: 0, y: 0, z: 0 }, load: 1, beat: 0, effort: 0, ...over }) as FlightState;
let puffs = 0, straws = 0;

/** Fly straight on for some seconds. */
function fly(over: Partial<FlightState>, { fps = 60, seconds = 1, ground = undefined as number | undefined, y = 100, beats = 0 } = {}): void {
  const wash = new WingWash(() => ground);
  for (let i = 0; i <= fps * seconds; i++) {
    const z = (i / fps) * PACE, at: Vec3 = { x: 0, y, z };
    EFFECTS.tick(i / fps);
    wash.update(state({ ...over, beat: (i / fps) * beats }), at, [new THREE.Vector3(6, y, z), new THREE.Vector3(-6, y, z)], 1 / fps);
  }
}

beforeEach(() => {
  const pool = EFFECTS.pool = new Pool(new THREE.DataTexture(), new THREE.DataTexture());
  puffs = straws = 0;
  pool.puff = pool.trail = () => { puffs++; };
  pool.chaff = () => { straws++; };
  EFFECTS.cloudAt = () => 0;
  EFFECTS.tick(-1e3);
});

describe('what the wings do to the air', () => {
  it('leaves nothing behind in level flight', () => {
    fly({ load: 1.1 });
    expect(puffs).toBe(0);
  });

  it('draws vapour off the tips in a hard turn, as much at 20 as at 120 steps a second', () => {
    fly({ load: 2.3 }, { fps: 20 });
    const slow = puffs;
    puffs = 0;
    fly({ load: 2.3 }, { fps: 120 });
    expect(slow).toBeGreaterThan(40);
    expect(puffs / slow).toBeGreaterThan(0.93);
    expect(puffs / slow).toBeLessThan(1.07);
  });

  it('tears a cloud once on the way in and once on the way out', () => {
    EFFECTS.cloudAt = ({ z }) => (z > 20 && z < 100 ? 1 : 0);
    fly({}, { seconds: 2 });
    const once = puffs;
    puffs = 0;
    fly({}, { seconds: 4 });
    expect(once).toBeGreaterThan(15);
    // The ring, the tongue behind, and shreds that peel off both wingtips for a second
    expect(puffs).toBeGreaterThan(once + 30 + 12 + 40);
    puffs = 0;
    fly({}, { seconds: 8 });
    const longer = puffs;
    puffs = 0;
    fly({}, { seconds: 4.5 });
    expect(longer).toBe(puffs);
  });

  it('blows straw off ground that is near, with every beat and not between them', () => {
    fly({ effort: 1 }, { ground: 95, beats: 2 });
    expect(straws).toBeGreaterThan(10);
    straws = 0;
    fly({ effort: 1 }, { ground: 95, beats: 0 });
    fly({ effort: 0 }, { ground: 95, beats: 2 });
    fly({ effort: 1 }, { ground: undefined, beats: 2 });
    expect(straws).toBe(0);
  });
});

describe('clouds, for the parts of the game that do not run on the graphics chip', () => {
  const noise = new THREE.Data3DTexture(new Uint8Array(readFileSync('assets/processed/cloud_noise.bin')), 128, 128, 128), field = new CloudField(noise);
  const at = (y: number) => Array.from({ length: 900 }, (_, i) => field.thicknessAt({ x: ((i % 30) - 15) * 190, y, z: (Math.floor(i / 30) - 15) * 190 }));

  it('are there at their own height, with gaps, and nowhere else', () => {
    field.low.value = 0.75;
    const share = at(620).filter((t) => t > 0.5).length / 900;
    expect(share).toBeGreaterThan(0.03);
    expect(share).toBeLessThan(0.97);
    expect(Math.max(...at(150))).toBe(0);
    expect(Math.max(...at(2300))).toBe(0);
  });
  it('stand as towers in the storm round the maelstrom, and leave its eye open', () => {
    field.low.value = 0.9;
    field.tempest.value = 1;
    field.update();
    const ring = (far: number, y: number) => Array.from({ length: 360 }, (_, i) => field.thicknessAt({ x: MAELSTROM[0] + Math.cos(i / 57.3) * far, y, z: MAELSTROM[1] + Math.sin(i / 57.3) * far }));
    expect(ring(1500, 2100).filter((v) => v > 0.5).length).toBeGreaterThan(40);
    expect(Math.max(...ring(300, 2100))).toBe(0);
    field.tempest.value = 0;
    field.update();
    expect(Math.max(...ring(1500, 2100))).toBe(0);
  });
});

it('softens the wisps without changing how much there is of them', () => {
  const noise = new Uint8Array(readFileSync('assets/processed/cloud_noise.bin')), soft = soften(noise), mean = (a: Uint8Array, step: number, from: number) => {
    let sum = 0;
    for (let i = from; i < a.length; i += step) sum += a[i]!;
    return sum / (a.length / step) / 255;
  };
  expect(soft.length).toBe(32 ** 3);
  expect(mean(soft, 1, 0)).toBeCloseTo(mean(noise, 2, 1), 2);
  expect(mean(soft, 1, 0)).toBeCloseTo(0.6, 2);
});

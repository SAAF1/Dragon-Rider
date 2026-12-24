import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BoxGeometry, Matrix4, Vector3 } from 'three/webgpu';
import { DECK, RAID_DECKS } from '../src/story/places';
import { figure, seats } from '../src/world/spectators';
import { GAP, KEPT, QUAY } from '../src/world/skarhold';
import { armoury, COURT_AT, courtyard } from '../src/world/academy';
import { COURT } from '../src/world/court';
import { Collider, type Contact } from '../src/physics/collider';
import { GROUPS, trayAt } from '../src/world/dressing';

/** Names of the models in a .glb file. */
function names(file: string): Set<string> {
  const bytes = readFileSync(new URL(`../assets/processed/${file}.glb`, import.meta.url));
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8')) as { nodes: { name: string }[] };
  return new Set(json.nodes.map((n) => n.name));
}

describe('things on the decks', () => {
  const near = names('arch_near'), props = names('arch_props');

  it.each(Object.entries(GROUPS))('%s has only models that exist, at every level of detail', (_, items) => {
    for (const [piece] of items) {
      const kit = piece === piece.toUpperCase() ? props : near;
      for (const lod of [0, 1, 2]) expect(kit).toContain(`${piece.toLowerCase()}_LOD${lod}`);
    }
  });

  it('gives no group the name of a model, which would hide it', () => {
    for (const name of Object.keys(GROUPS)) expect([...near, ...props]).not.toContain(`${name}_LOD0`);
  });

  it('has a close model for each plain piece that asks for one', () => {
    for (const piece of ['deck', 'rail', 'stair', 'lantern', 'rack']) expect(near).toContain(`${piece}_LOD0`);
  });
});

describe('the crane', () => {
  it('moves its tray without a jump, never faster than a few metres a second, all the way up and down', () => {
    let last = trayAt(0), low = Infinity, high = -Infinity;
    for (let t = 0; t < 200; t += 0.05) {
      const now = trayAt(t);
      expect(Math.abs(now - last)).toBeLessThan(0.08);
      [last, low, high] = [now, Math.min(low, now), Math.max(high, now)];
    }
    expect(high - low).toBeGreaterThan(30);
    expect(trayAt(-3)).toBeGreaterThanOrEqual(low);
  });
});

describe("the fishers' deck", () => {
  it('leaves the first walk of the story free, from where it starts to the gap in the rail', () => {
    expect(GAP).toEqual([DECK.rail.x, DECK.rail.z]);
    const turn = (17 * Math.PI) / 180;
    for (let far = 0; far < 13; far += 0.25) {
      const [dx, dz] = [DECK.start.x + Math.sin(DECK.ahead) * far - DECK.spawn.x, DECK.start.z + Math.cos(DECK.ahead) * far - DECK.spawn.z], left = dx * Math.cos(turn) - dz * Math.sin(turn), out = dx * Math.sin(turn) + dz * Math.cos(turn);
      for (const [piece, l, o] of QUAY) expect(Math.hypot(l - left, o - out), `${piece} beside the way, ${far} m on`).toBeGreaterThan(1.4);
    }
  });

  it('knows which decks the drakes burn and where the story has people in the raid', () => {
    expect(KEPT.map(([x, y, z]) => [x, y, z])).toEqual([...RAID_DECKS, ...DECK.folk].map((p) => p.toArray()));
  });

  it('keeps clear of everybody whom the story puts there', () => {
    const turn = (17 * Math.PI) / 180;
    // Kael, the elder, the villagers and Vael in actOne.ts and actTwo.ts
    for (const { x, z } of [DECK.spawn, ...DECK.folk, new Vector3(-1603.2, 0, 520), new Vector3(-1600.7, 0, 520.4), new Vector3(-1597, 0, 522.9), new Vector3(-1596.4, 0, 520.3)]) {
      const [dx, dz] = [x - DECK.spawn.x, z - DECK.spawn.z], left = dx * Math.cos(turn) - dz * Math.sin(turn), out = dx * Math.sin(turn) + dz * Math.cos(turn);
      for (const [piece, l, o] of QUAY) expect(Math.hypot(l - left, o - out), `${piece} at ${left.toFixed(1)}, ${out.toFixed(1)}`).toBeGreaterThan(piece === 'landing' ? 3.4 : 1.2);
    }
  });
});

describe("the academy's court", () => {
  const { posts, rounds, stone, beds } = courtyard();
  const from = (p: Vector3, z = 0) => Math.hypot(p.x - COURT_AT.x, p.z - COURT_AT.z - z);

  it('leaves the middle, where the scenes play, and the way in from the open edge to the story', () => {
    const free = (p: Vector3) => from(p, 7) > 16 && !(Math.abs(p.x - COURT_AT.x) < 10 && p.z > COURT_AT.z + 7);
    for (const { at } of posts) expect(free(at)).toBe(true);
    for (const { way } of rounds) way.forEach((p, i) => {
      for (let t = 0; t <= 1; t += 0.05) expect(free(p.clone().lerp(way[i + 1] ?? p, t))).toBe(true);
    });
  });

  it('has its gear side by side, with room to walk up to it', () => {
    const { saddle, fin, winch } = armoury();
    expect(Math.min(saddle.distanceTo(fin), fin.distanceTo(winch))).toBeGreaterThan(3);
    const inFront = (p: Vector3) => p.x > saddle.x - 1.5 && p.x < winch.x + 1.5 && p.z > saddle.z - 0.6 && p.z < saddle.z + 7;
    for (const { at } of posts) expect(inFront(at)).toBe(false);
    for (const { way } of rounds) way.forEach((p, i) => { for (let t = 0; t <= 1; t += 0.05) expect(inFront(p.clone().lerp(way[i + 1] ?? p, t))).toBe(false); });
  });

  it('stands on the round floor with everything', () => {
    for (const p of [...posts.map((x) => x.at), ...rounds.flatMap((x) => x.way), ...beds.map((x) => x.at), ...stone.map((x) => new Vector3().setFromMatrixPosition(x.matrix))]) expect(from(p)).toBeLessThan(COURT.radius - 1);
  });
});

describe('something solid that moves', () => {
  it('is met where it is now, not where it was', () => {
    const box = new BoxGeometry(2, 0.2, 2), matrix = new Matrix4(), out: Contact = { distance: 0, x: 0, y: 0, z: 0 };
    const solids = new Collider([{ position: box.attributes.position!.array, index: box.index!.array, matrix: matrix.elements, moves: true }]);
    expect(solids.nearest({ x: 0, y: 0.6, z: 0 }, 2, out)).toBe(true);
    expect(out.distance).toBeCloseTo(0.5);
    matrix.makeRotationY(0.2).setPosition(30, 5, 0);
    expect(solids.nearest({ x: 0, y: 0.6, z: 0 }, 2, out)).toBe(false);
    expect(solids.nearest({ x: 30, y: 5.4, z: 0 }, 2, out)).toBe(true);
    expect([out.distance, out.y].map((n) => +n.toFixed(3))).toEqual([0.3, 1]);
  });
});

describe('the crowd on the benches', () => {
  it('costs little', () => {
    const triangles = figure().index!.count / 3, people = seats().length;
    expect(people).toBeGreaterThan(60);
    expect(triangles * people).toBeLessThan(10_000);
  });

  it('has nobody sitting in somebody else', () => {
    const all = seats();
    all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(a.at.distanceTo(b.at)).toBeGreaterThan(0.55)));
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three/webgpu';
import { DECK } from '../src/story/places';
import { QUAY } from '../src/world/skarhold';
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
  it('keeps clear of everybody whom the story puts there', () => {
    const turn = (17 * Math.PI) / 180;
    // Kael, the elder, the villagers and Vael in actOne.ts and actTwo.ts
    for (const { x, z } of [DECK.spawn, ...DECK.folk, new Vector3(-1603.2, 0, 520), new Vector3(-1600.7, 0, 520.4), new Vector3(-1597, 0, 522.9), new Vector3(-1596.4, 0, 520.3)]) {
      const [dx, dz] = [x - DECK.spawn.x, z - DECK.spawn.z], left = dx * Math.cos(turn) - dz * Math.sin(turn), out = dx * Math.sin(turn) + dz * Math.cos(turn);
      for (const [piece, l, o] of QUAY) expect(Math.hypot(l - left, o - out), `${piece} at ${left.toFixed(1)}, ${out.toFixed(1)}`).toBeGreaterThan(piece === 'landing' ? 3.4 : 1.2);
    }
  });
});

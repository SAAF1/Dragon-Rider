import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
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

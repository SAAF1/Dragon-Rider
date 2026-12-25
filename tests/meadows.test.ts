import { readFileSync } from 'node:fs';
import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { GRASS, QUALITIES } from '../src/core/settings';
import { clumpTriangles, GRASS_LIMIT } from '../src/world/terrainGrass';
import { meadowCells, scatter, SPOT } from '../src/world/terrainMeadow';
import { plantKind } from '../src/world/terrainPlants';
import type { RockInstance } from '../src/world/terrainRocks';
import { strew } from '../src/world/terrainUndergrowth';
import { fernShape, flowerShape, heatherShape, litterShape, lumpShape, relicShape, rootShape, shrubShape, SPRIG, treeShape, vineShape } from '../src/world/terrainSprigs';

/** Two level triangles and one cliff: 40 m square, 50 m up. */
function table(): { geometry: BufferGeometry; rock: RockInstance } {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, 50, 0, 0, 50, 40, 40, 50, 0, 40, 50, 40, 40, 0, 0]), 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0]), 3));
  return { geometry, rock: { matrix: new Matrix4() } as RockInstance };
}

describe('level ground', () => {
  const { geometry, rock } = table();
  const cells = meadowCells(geometry, rock);
  it('covers all of the top and none of the cliff', () => {
    expect(cells.reduce((sum, c) => sum + c.area, 0)).toBeCloseTo(1600, 0);
    for (const c of cells) expect(c.radius).toBeLessThan(5);
  });
  it('scatters evenly, on the ground, and the same every time', () => {
    const spots = cells.map((c) => scatter(c, 0, 2, []));
    expect(spots.reduce((n, s) => n + s.length / SPOT, 0)).toBeGreaterThan(3000);
    for (const s of spots) for (let i = 0; i < s.length; i += SPOT) expect(s[i + 1]).toBeCloseTo(50);
    expect(scatter(cells[0]!, 0, 2, [])).toEqual(spots[0]);
  });
  it('leaves floors clear', () => {
    const house = { inverse: new Matrix4(), low: new Vector3(10, 49, 10), high: new Vector3(20, 60, 20) };
    for (const c of cells) {
      const s = scatter(c, 0, 4, [house]);
      for (let i = 0; i < s.length; i += SPOT) expect(s[i]! > 10 && s[i]! < 20 && s[i + 2]! > 10 && s[i + 2]! < 20).toBe(false);
    }
  });
  it('fills the corners round a round place, up to a ragged edge', () => {
    const nest = { inverse: new Matrix4(), low: new Vector3(10, 49, 10), high: new Vector3(20, 60, 20), round: true };
    const away = cells.flatMap((c) => {
      const s = scatter(c, 0, 4, [nest]);
      return Array.from({ length: s.length / SPOT }, (_, i) => Math.hypot(s[i * SPOT]! - 15, s[i * SPOT + 2]! - 15) / 5);
    });
    expect(Math.min(...away)).toBeGreaterThan(0.79);
    expect(away.some((d) => d < 0.95)).toBe(true);
    expect(cells.some((c) => {
      const s = scatter(c, 0, 4, [nest]);
      for (let i = 0; i < s.length; i += SPOT) if (s[i]! > 10 && s[i]! < 11 && s[i + 2]! > 10 && s[i + 2]! < 11) return true;
      return false;
    })).toBe(true);
  });
});

describe('plants with real shape', () => {
  it('uses the same sheet layout as the Blender script', () => {
    const source = readFileSync('pipeline/blender/terrain/sprigs.py', 'utf8');
    const rects = Object.fromEntries([...source.matchAll(/^ {4}\("(\w+)", \((\d+), (\d+), (\d+), (\d+)\)\),$/gm)].map((m) => [m[1], m.slice(2).map(Number)]));
    expect(rects).toEqual(SPRIG);
  });
  it.each([
    ...(['oak', 'pine', 'birch', 'snag'] as const).flatMap((kind, i) => [[kind, treeShape(kind, 31 + i * 10, false), 2600], [`far ${kind}`, treeShape(kind, 31 + i * 10, true), 600]] as const),
    ['bush', shrubShape(71, false), 200], ['upright bush', shrubShape(72, true), 200], ['litter', litterShape(), 2], ['relics', relicShape(93), 300], ['roots', rootShape(92), 260], ['creeper', vineShape(91), 370], ['fern', fernShape(81), 120],
    ['heather', heatherShape(82), 50], ['flowers', flowerShape(83), 30], ['stone', lumpShape(84), 200],
  ] as const)('%s is whole and within its triangles', (_, shape, limit) => {
    for (const a of Object.values(shape.attributes)) expect([...a.array].every(Number.isFinite)).toBe(true);
    expect((shape.index ?? shape.attributes.position!).count / 3).toBeLessThanOrEqual(limit);
  });
  it('swaps every upright card for a shape and leaves creepers alone', () => {
    expect([0, 4, 8, 9, 10, 110, 11, 12].map(plantKind)).toEqual(['tree', 'bush', 'low', 'bush', 'low', 'low', 'vine', 'vine']);
  });
});

it('has room for a useful amount of grass', () => {
  // A gaming computer may have more of it than a laptop may have of everything
  expect(GRASS.cinematic.triangles).toBeLessThanOrEqual(100_000);
  for (const t of clumpTriangles) expect(t).toBeLessThan(GRASS.cinematic.triangles / 1000);
});

it('grows more and further with every step up in quality', () => {
  const steps = QUALITIES.map((q) => GRASS[q]);
  for (let i = 1; i < steps.length; i++) for (const k of ['triangles', 'reach', 'density'] as const) expect(steps[i]![k]).toBeGreaterThan(steps[i - 1]![k]);
  expect(GRASS_LIMIT).toBe(GRASS.ultra.triangles);
});

it('lets no fallen leaves lie on the side of a stone', () => {
  const at = (slope: number) => [0, 0, 0, 0.5, slope, 0, Math.sqrt(1 - slope * slope), 1];
  const deep = () => 1;
  expect(strew(new Float32Array(at(0.2)), deep)).toHaveLength(8);
  expect(strew(new Float32Array(at(0.69)), deep)).toHaveLength(0);
});

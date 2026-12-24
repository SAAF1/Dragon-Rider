import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { rng } from '../src/world/noise';
import { formationPlacements, LANE, type Formation } from '../src/world/terrainLayout';
import { cardRect, plantShare } from '../src/world/terrainPlants';
import { ZONES } from '../src/world/zones';

const REACH = 120;
const layout = formationPlacements(() => REACH, rng(7));
const files = readdirSync('assets/processed');

describe('terrain layout', () => {
  it('keeps the flight lane down the canyon clear', () => {
    const [ax, az] = ZONES.cloudsea.centre;
    for (const list of [layout.stack_mesa, layout.stack_needle, layout.stack_wall, layout.stack_split]) {
      for (const { position: [x, , z], scale } of list) {
        if (Math.abs(z - az) > 1100 || Math.abs(x - ax) > 700) continue;
        const width = Array.isArray(scale) ? scale[0] : (scale ?? 1);
        expect(Math.abs(x - ax) - REACH * width).toBeGreaterThanOrEqual(LANE - 1);
      }
    }
  });
  it('gives Skarhold three spires that reach the village', () => {
    expect(layout.spire).toHaveLength(3);
    for (const { scale } of layout.spire) expect(836 * (Array.isArray(scale) ? scale[1] : scale!)).toBeGreaterThan(600);
  });
  it.each(Object.keys(layout) as Formation[])('has every built file for %s', (name) => {
    for (const f of [`${name}.glb`, `terrain_${name}.webp`, `terrain_${name}.json`]) expect(files).toContain(f);
  });
});

describe('plants', () => {
  it('thins with distance and never disappears', () => {
    expect(plantShare(0)).toBe(1);
    const shares = [600, 1200, 2400, 9000].map(plantShare);
    expect([...shares].sort((a, b) => b - a)).toEqual(shares);
    expect(shares.at(-1)).toBeGreaterThan(0);
  });
  it('uses the same atlas layout as the Blender script', () => {
    const source = readFileSync('pipeline/blender/terrain/plants.py', 'utf8');
    const cards = [...source.matchAll(/^ {4}\("\w+".*\((\d+), (\d+), (\d+), (\d+)\)\),$/gm)].map((m) => m.slice(1).map((v) => +v / 2048));
    expect(cards).toHaveLength(16);
    cards.forEach((rect, i) => expect(cardRect(i)).toEqual(rect));
  });
});

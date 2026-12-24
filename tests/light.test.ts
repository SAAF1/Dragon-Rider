import { describe, expect, it } from 'vitest';
import { arriving, directions, noGlow, shine } from '../src/light/harmonics';
import { buildRock, measureOpenness, measureSun, type Grid } from '../src/light/openness';

/** A closed box as twelve triangles. */
function box([x0, y0, z0]: number[], [x1, y1, z1]: number[]): number[] {
  const p = (i: number) => [i & 1 ? x1! : x0!, i & 2 ? y1! : y0!, i & 4 ? z1! : z0!];
  return [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]].flatMap(([a, b, c, d]) => [a!, b!, c!, a!, c!, d!].flatMap(p));
}
const fine: Grid = { low: [-600, 0, -600], cell: 10, size: [120, 60, 120] }, grid: Grid = { low: [-600, 0, -600], cell: 20, size: [60, 30, 60] };

describe('light from every side', () => {
  const ways = directions(400), angle = (4 * Math.PI) / 400;

  it('lights every side alike under an even sky', () => {
    const glow = noGlow();
    for (const [x, y, z] of ways) shine(glow, x, y, z, [1, 1, 1], angle);
    for (const [x, y, z] of [[0, 1, 0], [1, 0, 0], [0, -1, 0]] as const) expect(arriving(glow, x, y, z)[1]).toBeCloseTo(Math.PI, 1);
  });

  it('lights the side that faces a bright half of the sky', () => {
    const glow = noGlow();
    for (const [x, y, z] of ways) if (y > 0) shine(glow, x, y, z, [0, 0, 1], angle);
    expect(arriving(glow, 0, 1, 0)[2]).toBeGreaterThan(2.8);
    expect(arriving(glow, 0, -1, 0)[2]).toBeLessThan(0.3);
  });
});

describe('how open each place is', () => {
  // Two long walls with a lane 80 m wide between them
  const rock = buildRock(new Float32Array([...box([-240, 0, -500], [-40, 400, 500]), ...box([40, 0, -500], [240, 400, 500])]), fine);
  const open = measureOpenness(rock, grid);
  const at = (x: number, y: number, z: number) => (Math.floor((z + 600) / 20) * 30 + Math.floor(y / 20)) * 60 + Math.floor((x + 600) / 20);
  const seen = (x: number, y: number, z: number, n: number[]) => {
    const i = at(x, y, z) * 4, lean = (k: number) => (open[i + k]! - 128) / 127;
    return open[i + 3]! / 255 + (2 / 3) * (lean(0) * n[0]! + lean(1) * n[1]! + lean(2) * n[2]!);
  };

  it('is fully open far from rock, and dim at the foot of a canyon', () => {
    expect(seen(-550, 550, -550, [0, 1, 0])).toBeGreaterThan(0.9);
    expect(seen(5, 30, 5, [0, 1, 0])).toBeLessThan(0.55);
    expect(seen(5, 350, 5, [0, 1, 0])).toBeGreaterThan(seen(5, 30, 5, [0, 1, 0]) + 0.2);
  });

  it('knows which side is open', () => {
    expect(seen(255, 200, 5, [1, 0, 0])).toBeGreaterThan(seen(255, 200, 5, [-1, 0, 0]) + 0.5);
  });

  it('puts the lee of a wall in shadow', () => {
    const lit = measureSun(rock, grid, [Math.SQRT1_2, Math.SQRT1_2, 0]);
    expect(lit[at(300, 100, 5)]).toBeGreaterThan(200);
    expect(lit[at(-255, 100, 5)]).toBeLessThan(60);
  });
});

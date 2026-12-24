import { describe, expect, it } from 'vitest';
import { newBit, PIECE, piecesOf, take } from '../src/world/closeRock';

describe('cutting up the faces of a cliff', () => {
  // Two triangles that share an edge, one of them with a much longer side than the other
  const whole = { points: Float32Array.of(0, 0, 0, 20, 0, 0, 0, 7, 0, 20, 30, 4), index: Uint32Array.of(0, 1, 2, 1, 3, 2) }, MOST = 256;
  const pieces = (triangle: number) => Array.from({ length: piecesOf(whole, triangle * 3) }, (_, i) => [...take(whole, triangle * MOST + i, newBit()).at]);
  const corners = (at: number[]) => [at.slice(0, 3), at.slice(3, 6), at.slice(6, 9)] as [number[], number[], number[]];
  const cross = ([a, b, c]: [number[], number[], number[]]) => {
    const [u, v] = [b.map((n, i) => n - a[i]!), c.map((n, i) => n - a[i]!)] as [number[], number[]];
    return [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!] as [number, number, number];
  };
  const area = (at: number[]) => Math.hypot(...cross(corners(at))) / 2;
  const triangle = (t: number) => [0, 1, 2].flatMap((k) => [...whole.points.subarray(whole.index[t * 3 + k]! * 3, whole.index[t * 3 + k]! * 3 + 3)]);

  it('covers each face once, facing the same way, in pieces of a few metres', () => {
    for (const t of [0, 1]) {
      const all = pieces(t), way = cross(corners(triangle(t)));
      expect(all.length).toBeGreaterThan(4);
      expect(all.reduce((sum, at) => sum + area(at), 0)).toBeCloseTo(area(triangle(t)), 3);
      for (const at of all) {
        const c = corners(at), n = cross(c);
        expect(n[0] * way[0] + n[1] * way[1] + n[2] * way[2]).toBeGreaterThanOrEqual(-1e-6);
        for (let k = 0; k < 3; k++) expect(Math.hypot(...c[k]!.map((v, i) => v - c[(k + 1) % 3]![i]!))).toBeLessThan(PIECE * 2);
      }
    }
  });

  it('leaves no gap along an edge that two faces share', () => {
    const along = (t: number) => {
      const found = new Set<string>();
      for (const at of pieces(t)) for (const [x, y, z] of corners(at) as unknown as [number, number, number][]) if (Math.abs(z) < 1e-6 && Math.abs(x / 20 + y / 7 - 1) < 1e-6) found.add(`${x.toFixed(3)},${y.toFixed(3)}`);
      return [...found].sort();
    };
    expect(along(0).length).toBeGreaterThan(3);
    expect(along(0)).toEqual(along(1));
  });
});

import { describe, expect, it } from 'vitest';
import { shatter, type Shell } from '../src/world/closeRock';

describe('cutting up the faces of a cliff', () => {
  // Two triangles that share an edge, one of them with a much longer side than the other
  const points = Float32Array.of(0, 0, 0, 20, 0, 0, 0, 7, 0, 20, 30, 4), normals = Float32Array.from({ length: 12 }, (_, i) => (i % 3 === 2 ? 1 : 0));
  const whole: Shell = { points, normals, uv: new Float32Array(8), colour: new Float32Array(12), swell: new Float32Array(4), index: Uint32Array.of(0, 1, 2, 1, 3, 2) };
  const cut = shatter(whole), at = (i: number) => [...cut.points.subarray(i * 3, i * 3 + 3)];
  const area = (s: Shell) => {
    let sum = 0;
    for (let t = 0; t < s.index.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => [...s.points.subarray(s.index[t + k]! * 3, s.index[t + k]! * 3 + 3)]) as [number[], number[], number[]];
      const [u, v] = [b.map((n, i) => n - a[i]!), c.map((n, i) => n - a[i]!)] as [number[], number[]];
      sum += Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) / 2;
    }
    return sum;
  };

  it('keeps the surface as it is, in pieces of a few metres', () => {
    expect(area(cut)).toBeCloseTo(area(whole), 2);
    for (let t = 0; t < cut.index.length; t += 3) for (let k = 0; k < 3; k++) {
      const [p, q] = [at(cut.index[t + k]!), at(cut.index[t + ((k + 1) % 3)]!)] as [number[], number[]];
      expect(Math.hypot(...p.map((n, i) => n - q[i]!))).toBeLessThan(13);
    }
  });

  it('leaves no gap along an edge that two faces share', () => {
    const on = (from: number, to: number) => {
      const found = new Set<string>();
      for (let i = from; i < to; i++) {
        const [x, y, z] = at(cut.index[i]!) as [number, number, number];
        if (Math.abs(z) < 1e-5 && Math.abs(x / 20 + y / 7 - 1) < 1e-5) found.add(`${x.toFixed(3)},${y.toFixed(3)}`);
      }
      return [...found].sort();
    };
    // The first face has edges of up to 21 m, so it comes first in sixteen pieces
    const n = cut.index.length;
    expect(on(0, n).length).toBeGreaterThan(3);
    const near = on(0, 48), far = on(48, n);
    for (const p of far) expect(near).toContain(p);
  });
});

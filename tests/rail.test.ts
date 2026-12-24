import { describe, expect, it } from 'vitest';
import { chain, curve, motionOn } from '../src/play/rail';

describe('rails in a row', () => {
  const o = { x: 0, y: 0, z: 0 }, a = { x: 0, y: 2, z: 10 }, b = { x: 5, y: 2, z: 30 }, v = { x: 1, y: 0, z: 9 };
  const way = chain(curve(o, o, a, v, 2, { effort: () => 1 }), curve(a, v, b, v, 3));
  it('lead on without a jump in place or speed', () => {
    expect(way.seconds).toBe(5);
    expect(way.at(2)).toEqual(a);
    expect(way.at(5).z).toBeCloseTo(30);
    const before = motionOn(way, 1.95).v, after = motionOn(way, 2.05).v;
    expect(Math.hypot(before.x - after.x, before.y - after.y, before.z - after.z)).toBeLessThan(1);
  });
  it('keep what each says about the wings', () => {
    expect([way.effort!(1), way.effort!(3)]).toEqual([1, 0.4]);
  });
});

import { describe, expect, it } from 'vitest';
import { aim, off, Watch, WATCH, type Lamp } from '../src/story/watch';

const LAMP: Lamp = { at: { x: 0, y: 200, z: 0 }, from: { x: -80, y: 100, z: 150 }, to: { x: 80, y: 100, z: 150 }, round: 12, phase: 0 };
const run = (watch: Watch, seconds: number, where: (t: number) => { x: number; y: number; z: number }) => {
  for (let t = 0; t < seconds && !watch.caught; t += 0.05) watch.update(where(t), t, 0.05);
};

describe('the lantern watch', () => {
  it('sweeps its beam from one end to the other', () => {
    expect(aim(LAMP, 3).x).toBeCloseTo(80);
    expect(aim(LAMP, 9).x).toBeCloseTo(-80);
    expect(off(LAMP, 3, LAMP.to)).toBeCloseTo(0);
  });
  it('catches whoever stays in the light, and nobody who only crosses it', () => {
    const slow = new Watch([LAMP], () => 1), quick = new Watch([LAMP], () => 1);
    run(slow, 12, (t) => aim(LAMP, t));
    expect(slow.caught).toBe(true);
    run(quick, 12, () => ({ x: 0, y: 100, z: 150 }));
    expect(quick.caught).toBe(false);
  });
  it('sees nobody behind rock or beyond its reach, and forgets', () => {
    const hidden = new Watch([LAMP], () => 0.7), far = new Watch([{ ...LAMP, at: { x: 0, y: 200, z: -WATCH.reach } }], () => 1);
    run(hidden, 5, (t) => aim(LAMP, t));
    run(far, 5, (t) => aim(LAMP, t));
    expect([hidden.seen, far.seen]).toEqual([0, 0]);
    const watch = new Watch([LAMP], () => 1);
    run(watch, 1, (t) => aim(LAMP, t));
    expect(watch.seen).toBeGreaterThan(0.3);
    for (let t = 0; t < 2; t += 0.05) watch.update({ x: 0, y: 900, z: 0 }, t, 0.05);
    expect(watch.seen).toBe(0);
  });
});

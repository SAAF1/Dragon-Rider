import { describe, expect, it } from 'vitest';
import { Contest } from '../src/story/clash';

const run = (fire: (t: number) => boolean, seconds: number) => {
  const c = new Contest();
  let t = 0;
  for (; t < seconds && !c.won; t += 1 / 60) c.step(fire(t), 1 / 60);
  return { c, t };
};
describe('fire against fire', () => {
  it('is won by whoever holds the fire, through two rallies, in ten to twenty-five seconds', () => {
    const { c, t } = run(() => true, 60);
    expect(c.won).toBe(true);
    expect(c.rallied).toBe(2);
    expect(t).toBeGreaterThan(10);
    expect(t).toBeLessThan(25);
  });
  it('cannot be lost, nor won without fire', () => {
    const { c } = run(() => false, 60);
    expect(c.won).toBe(false);
    expect(c.share).toBeGreaterThan(0.1);
    expect(run((t) => t > 20, 60).c.won).toBe(true);
  });
  it('is won by whoever lets go now and then as well', () => {
    expect(run((t) => t % 3 < 2.5, 90).c.won).toBe(true);
  });
});

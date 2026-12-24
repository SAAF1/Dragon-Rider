import { describe, expect, it } from 'vitest';
import { Pace } from '../src/core/pace';

/** A computer that needs base milliseconds plus some for each pixel, with a screen that shows 60 pictures a second. */
function play(base: number, perPixel: number, cap: number, seconds: number) {
  const pace = new Pace();
  let now = 0, changes = 0, took = 16;
  while (now < seconds * 1000) {
    const cost = base + perPixel * pace.ratio(cap) ** 2;
    took = Math.ceil(cost / 16.67) * 16.67;
    now += took;
    if (pace.note(took, now, cap)) changes++;
  }
  return { ratio: pace.ratio(cap), took, changes };
}

describe('the pace', () => {
  it('leaves a fast computer alone', () => {
    expect(play(3, 4, 1.5, 60)).toMatchObject({ ratio: 1.5, changes: 0 });
  });
  it('draws fewer pixels on one that is too slow, until it is quick', () => {
    const { ratio, took } = play(4, 16, 1.5, 20);
    expect(ratio).toBeLessThan(1);
    expect(took).toBeLessThan(17);
  });
  it('does not go back and forth', () => {
    expect(play(4, 16, 1.5, 80).changes).toBeLessThan(5);
  });
  it('never goes below what can still be looked at', () => {
    expect(play(60, 40, 1, 60).ratio).toBeCloseTo(0.6);
    expect(play(60, 40, 1.5, 60).ratio).toBeCloseTo(0.75);
  });
});

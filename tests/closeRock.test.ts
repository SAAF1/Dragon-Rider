import { describe, expect, it } from 'vitest';
import { CLOSE_TILE, heightAt, HEIGHTS, Space } from '../src/world/closeRock';

describe('close rock', () => {
  it('reads the same height one repeat of the scan further on', () => {
    const map = Uint8Array.from({ length: HEIGHTS * HEIGHTS }, (_, i) => (i * 7919) % 251);
    const here = heightAt(map, 3.1, 8.2, 5.7, 0.8, 0.1, 0.59);
    expect(here).toBeGreaterThan(0);
    expect(here).toBeLessThan(1);
    expect(heightAt(map, 3.1 + CLOSE_TILE, 8.2 - CLOSE_TILE, 5.7 + CLOSE_TILE * 3, 0.8, 0.1, 0.59)).toBeCloseTo(here, 6);
  });

  it('hands out room, never the same twice, and gets all of it back', () => {
    const space = new Space(1000), taken = new Map<number, number>();
    let seed = 5;
    for (let step = 0; step < 4000; step++) {
      seed = (seed * 48271) % 2147483647;
      if (seed % 3 && taken.size < 40) {
        const size = 1 + (seed % 60), start = space.take(size);
        if (start < 0) continue;
        expect(start + size).toBeLessThanOrEqual(1000);
        for (const [s, l] of taken) expect(start + size <= s || s + l <= start).toBe(true);
        taken.set(start, size);
      } else {
        const first = [...taken][seed % Math.max(taken.size, 1)];
        if (!first) continue;
        space.give(...first);
        taken.delete(first[0]);
      }
    }
    for (const run of taken) space.give(...run);
    expect(space.take(1000)).toBe(0);
  });
});

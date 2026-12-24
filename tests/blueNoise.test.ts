import { expect, it } from 'vitest';
import { blueNoise } from '../src/rendering/blueNoise';

it('is spread evenly, differs from pixel to pixel, and has no coarse stains', () => {
  const size = 64, values = blueNoise(size);
  const mean = values.reduce((a, b) => a + b) / values.length;
  expect(mean).toBeCloseTo(0.5, 3);
  let step = 0, stain = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) step += Math.abs(values[y * size + x]! - values[y * size + ((x + 1) % size)]!) / values.length;
  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      let sum = 0;
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) sum += values[(y + j) * size + x + i]! / 16;
      stain += (sum - 0.5) ** 2 / 256;
    }
  }
  // In plain noise neighbours are a third apart on average, and blocks of 4 by 4 off by 0.072
  expect(step).toBeGreaterThan(0.355);
  expect(Math.sqrt(stain)).toBeLessThan(0.04);
});

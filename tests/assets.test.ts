import { expect, it } from 'vitest';
import { pickLod } from '../src/world/assets';

it.each([[0, 0], [99, 0], [100, 1], [499, 1], [500, 2], [9999, 2]])('at %i m uses level of detail %i', (distance, level) => {
  expect(pickLod(distance, [100, 500])).toBe(level);
});

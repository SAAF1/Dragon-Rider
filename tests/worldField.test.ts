import { describe, expect, it } from 'vitest';
import { WorldField } from '../src/light/worldField';
import { MOODS } from '../src/light/moods';

const calm = { ...Object.values(MOODS)[0]!, storm: 0, veil: 0, swell: 0.3 };
const storm = { ...calm, storm: 1, veil: 0.9, swell: 1 };
const run = (field: WorldField, mood: typeof calm, from: number, seconds: number) => {
  for (let t = from; t < from + seconds; t += 0.1) field.update(t, mood);
  return from + seconds;
};

describe('the world\'s air', () => {
  it('has lulls and gusts, and they travel with the wind', () => {
    const field = new WorldField();
    const seen = Array.from({ length: 400 }, (_, i) => field.gustAt((i % 20) * 37, Math.floor(i / 20) * 41));
    expect(Math.min(...seen)).toBeLessThan(0.3);
    expect(Math.max(...seen)).toBeGreaterThan(0.7);
    const before = field.gustAt(100, 50);
    run(field, calm, 0, 20);
    const { x, y } = field.travel.value;
    expect(Math.hypot(x, y)).toBeGreaterThan(50);
    expect(field.gustAt(100 + x, 50 + y)).toBeCloseTo(before, 5);
  });

  it('blows harder in a storm', () => {
    const field = new WorldField();
    const t = run(field, calm, 0, 10), before = field.wind.value.length();
    run(field, storm, t, 10);
    expect(field.wind.value.length()).toBeGreaterThan(before * 1.6);
  });

  it('soaks things quickly and lets them dry slowly', () => {
    const field = new WorldField();
    field.settle(calm);
    expect(field.wet.value).toBe(0);
    let t = run(field, storm, 0, 60);
    const soaked = field.wet.value;
    expect(soaked).toBeGreaterThan(0.8);
    t = run(field, calm, t, 60);
    expect(field.rain.value).toBeLessThan(0.01);
    expect(field.wet.value).toBeGreaterThan(0.4);
    run(field, calm, t, 700);
    expect(field.wet.value).toBeLessThan(0.05);
  });
});

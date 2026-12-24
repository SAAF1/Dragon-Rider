import { describe, expect, it } from 'vitest';
import { MOODS, type Mood } from '../src/light/moods';
import { Weather, type Region } from '../src/light/weather';

const REGIONS: Region[] = [
  { mood: MOODS.arches_golden, centre: [900, -200], altitude: [600, 1500] },
  { mood: MOODS.storm_crown, centre: [-1000, -2300], altitude: [1900, 2500] },
  { mood: MOODS.golden_clouds, centre: [0, 1600], altitude: [0, 400] },
];
const fresh = () => new Weather(REGIONS, MOODS.arches_golden, 1);
const KEYS = Object.keys(MOODS.arches_golden) as Exclude<keyof Mood, 'tempest'>[];

describe('weather', () => {
  it('starts exactly as the light it takes over from', () => {
    const w = fresh();
    w.update(900, 900, -200, 0);
    for (const k of KEYS) expect(w.now[k], k).toBeCloseTo(MOODS.arches_golden[k], 1);
    expect(w.heading).toBe(1);
  });

  it('brings the storm as you fly to the crown, and never jumps on the way', () => {
    const w = fresh(), size: Partial<Record<keyof Mood, number>> = { height: 14, haze: 5, mist: 0.002 };
    let before = { ...w.now };
    for (let i = 1; i <= 1800; i++) {
      const s = i / 1800;
      w.update(900 - 1900 * s, 900 + 1300 * s, -200 - 2100 * s, i / 30);
      for (const k of KEYS) expect(Math.abs(w.now[k] - before[k]) / (size[k] ?? 1), k).toBeLessThan(0.01);
      before = { ...w.now };
    }
    expect(w.now.storm).toBeGreaterThan(0.75);
  });

  it('keeps the sun up through the whole day, both high and low', () => {
    const w = fresh(), heights: number[] = [];
    for (let t = 0; t < 3600; t += 5) {
      w.update(900, 900, -200, t);
      heights.push(w.now.height);
      for (const k of ['cover', 'veil', 'storm', 'swell'] as const) expect(w.now[k]).toBeGreaterThanOrEqual(0), expect(w.now[k]).toBeLessThanOrEqual(1);
      expect(w.now.mist).toBeGreaterThan(0);
    }
    expect(Math.min(...heights)).toBeGreaterThan(2.5);
    expect(Math.min(...heights)).toBeLessThan(4);
    expect(Math.max(...heights)).toBeGreaterThan(30);
  });

  it('dims and clears as clouds cross the sun', () => {
    const w = fresh(), veils: number[] = [];
    for (let t = 0; t < 600; t += 0.5) w.update(900, 900, -200, t), veils.push(w.now.veil);
    expect(Math.max(...veils) - Math.min(...veils)).toBeGreaterThan(0.15);
  });

  it('lets a scene take the light and give it back', () => {
    const w = fresh();
    w.take(MOODS.storm_crown, 4);
    for (let t = 0; t <= 6; t += 0.1) w.update(900, 900, -200, t);
    for (const k of KEYS) expect(w.now[k], k).toBeCloseTo(MOODS.storm_crown[k], 5);
    w.release(4);
    for (let t = 6; t <= 12; t += 0.1) w.update(900, 900, -200, t);
    expect(w.now.storm).toBeLessThan(0.1);
  });
});

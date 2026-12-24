import { describe, expect, it } from 'vitest';
import { Sky, type Rgb } from '../src/light/sky';

const at = (degrees: number) => Math.sin((degrees * Math.PI) / 180);
const look = (sky: Sky, sun: number, up: number, toSun: number): Rgb => sky.radiance(at(sun), at(up), toSun, [0, 0, 0]);
const grey = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

describe('the light of the sky', () => {
  const clear = new Sky(1), hazy = new Sky(8);

  it('is white from a high sun, gold from a low one and red at the horizon', () => {
    const [noon, evening, dusk] = [60, 9, 1].map((s) => clear.sunlight(at(s)));
    expect(noon![2] / noon![0]).toBeGreaterThan(0.72);
    expect(evening![2] / evening![0]).toBeLessThan(0.55);
    expect(dusk![2] / dusk![0]).toBeLessThan(0.1);
    expect(grey(noon!)).toBeGreaterThan(grey(evening!));
    expect(grey(evening!)).toBeGreaterThan(grey(dusk!));
  });

  it('is blue overhead and paler at the horizon', () => {
    const above = look(clear, 45, 80, 0.7), low = look(clear, 45, 3, 0);
    expect(above[2] / above[0]).toBeGreaterThan(2.5);
    expect(low[2] / low[0]).toBeLessThan(above[2] / above[0] * 0.75);
    expect(grey(low)).toBeGreaterThan(grey(above));
  });

  it('glows round the sun, and wider in haze', () => {
    const glow = (sky: Sky) => grey(look(sky, 12, 12, Math.cos(0.2))) / grey(look(sky, 12, 12, -0.9));
    expect(glow(clear)).toBeGreaterThan(1.3);
    expect(glow(hazy)).toBeGreaterThan(glow(clear));
  });

  it('turns warm towards a setting sun and stays cool behind it', () => {
    const towards = look(clear, 4, 4, 0.97), away = look(clear, 4, 25, -0.9);
    expect(towards[0]).toBeGreaterThan(towards[2]);
    expect(away[2]).toBeGreaterThan(away[0]);
  });

  it('never gives a broken or negative colour', () => {
    for (const sky of [clear, hazy]) for (const sun of [-3, 0, 5, 30, 90]) for (const up of [0, 1, 20, 90]) for (const toSun of [-1, 0, 1]) {
      for (const v of look(sky, sun, up, toSun)) expect(v).toBeGreaterThanOrEqual(0), expect(Number.isFinite(v)).toBe(true);
    }
  });
});

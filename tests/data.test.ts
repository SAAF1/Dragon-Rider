import { existsSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import spec from '../art_bible/art_bible_spec.json';
import shotData from '../src/core/shots.json';
import { VIEWS } from '../src/core/shots';
import { DEFAULTS, parseSettings, pixelsPerPoint, suggested } from '../src/core/settings';
import { ZONES, WORLD_SIZE, type ZoneId } from '../src/world/zones';

const all = [...shotData.shots, ...shotData.extraViews];

describe('art bible spec', () => {
  it('covers every plate', () => {
    const plates = readdirSync('art_bible').filter((f) => f.endsWith('.jpg')).map((f) => f.replace('.jpg', ''));
    expect(Object.keys(spec.plates).sort()).toEqual(plates.sort());
  });
  it('has valid colours and ranges', () => {
    for (const s of Object.values(spec.swatches)) expect(s.hex).toMatch(/^#[0-9a-f]{6}$/);
    for (const m of Object.values(spec.materials)) {
      expect(m.roughness[0]).toBeLessThanOrEqual(m.roughness[1]!);
      expect(m.plate in spec.plates).toBe(true);
    }
  });
});

describe('shots', () => {
  it('has the 10 critic views from the master prompt, each with a real plate', () => {
    expect(shotData.shots).toHaveLength(10);
    for (const s of all) expect(existsSync(`art_bible/${s.plate}.jpg`), s.id).toBe(true);
  });
  it('never gates a shot before its subject exists', () => {
    for (const s of all) expect(s.gatesFrom, s.id).toBeGreaterThanOrEqual(s.availableFrom);
  });
  it('gives every available view a camera, look and zone', () => {
    for (const v of VIEWS) {
      expect(v.camera?.position, v.id).toHaveLength(3);
      expect(v.look in spec.looks, v.id).toBe(true);
      expect(v.zone in ZONES, v.id).toBe(true);
    }
  });
});

describe('zones', () => {
  it.each(Object.entries(ZONES))('%s sits inside the world and has an available view', (id, zone) => {
    for (const c of zone.centre) expect(Math.abs(c)).toBeLessThan(WORLD_SIZE / 2);
    expect(VIEWS.find((v) => v.id === zone.view)?.zone).toBe(id as ZoneId);
  });
});

describe('settings', () => {
  it.each([null, '', '{broken', 'null', '{"quality":"best","invertPitch":"yes"}'])('falls back safely from %s', (raw) => {
    expect(parseSettings(raw)).toEqual(DEFAULTS);
  });
  it.each([
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 (0x00002704) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'ultra'], ['NVIDIA GeForce RTX 4070', 'ultra'], ['NVIDIA GeForce RTX 5090', 'ultra'],
    ['NVIDIA GeForce RTX 4080 Laptop GPU', 'cinematic'], ['NVIDIA GeForce RTX 3060', 'cinematic'], ['AMD Radeon RX 7900 XTX', 'ultra'], ['AMD Radeon RX 6800', 'cinematic'],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)', 'balanced'], ['ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Max, Unspecified Version)', 'cinematic'],
    ['NVIDIA GeForce GTX 1080', 'balanced'], ['Intel(R) Iris(R) Xe Graphics', 'balanced'], ['', 'balanced'],
  ])('suggests for %s: %s', (card, quality) => {
    expect(suggested(card)).toBe(quality);
  });
  it('draws finer than a plain screen on ultra only, and never more than 4K for it', () => {
    expect(pixelsPerPoint('cinematic', 1, 1920 * 1080)).toBe(1);
    expect(pixelsPerPoint('ultra', 1, 1920 * 1080)).toBe(1.4);
    expect(pixelsPerPoint('ultra', 1, 3840 * 2160)).toBe(1);
    expect(pixelsPerPoint('ultra', 1.5, 2560 * 1440)).toBe(1.5);
    expect(pixelsPerPoint('balanced', 2, 1440 * 900)).toBe(1.5);
  });
  it('keeps valid values', () => {
    expect(parseSettings('{"quality":"cinematic","invertPitch":true}')).toEqual({ ...DEFAULTS, quality: 'cinematic', invertPitch: true });
  });
});

import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { FIRES, flash, strike } from '../src/light/fires';

describe('lightning', () => {
  const eye = new THREE.Vector3(0, 2000, 0), power = () => FIRES.lightning.glow.value.b;
  const watch = (storm: number, calm = false) => Array.from({ length: 6000 }, (_, i) => (strike(eye, i / 30, storm, calm), power()));

  it('falls in a storm and never in fair weather', () => {
    expect(Math.max(...watch(0.9))).toBeGreaterThan(5);
    expect(Math.max(...watch(0.3))).toBe(0);
  });

  it('never flashes more than three times in a second', () => {
    const bright = watch(1), rises = bright.map((b, i) => (i > 0 && b > 4 && bright[i - 1]! <= 4 ? 1 : 0) as number);
    for (let i = 0; i + 30 < rises.length; i++) expect(rises.slice(i, i + 30).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(3);
  });

  it('swells slowly for players who asked for less motion', () => {
    const calm = watch(1, true);
    expect(Math.max(...calm)).toBeGreaterThan(1);
    for (let i = 1; i < calm.length; i++) expect(Math.abs(calm[i]! - calm[i - 1]!)).toBeLessThan(0.6);
  });

  it('fades out', () => expect(flash(2)).toBeLessThan(0.001));
});

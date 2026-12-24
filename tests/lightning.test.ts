import * as THREE from 'three/webgpu';
import { afterEach, expect, it } from 'vitest';
import { callDown, FIRES, strike } from '../src/light/fires';

const eye = new THREE.Vector3(0, 1500, 0), high = new THREE.Vector3(100, 2000, 0), low = new THREE.Vector3(100, 1500, 0);
const bright = () => FIRES.lightning.glow.value.b;
afterEach(() => strike(eye, 1e6, 0, false)); // long after any stroke

it('a bolt that a scene calls down lights the world where it falls, and then goes out', () => {
  callDown(high, low);
  strike(eye, 10, 0, false);
  strike(eye, 10.05, 0, false);
  expect(bright()).toBeGreaterThan(5);
  expect(FIRES.lightning.to.value.distanceTo(low)).toBe(0);
  strike(eye, 11.5, 0, false);
  expect(bright()).toBe(0);
});

it('a second call in the same moment does not flash again', () => {
  callDown(high, low);
  strike(eye, 20, 0, false);
  callDown(low, high);
  strike(eye, 20.2, 0, false);
  expect(FIRES.lightning.to.value.distanceTo(low)).toBe(0);
});

it('swells softly for players who want it calm', () => {
  callDown(high, low);
  let most = 0;
  for (let t = 30; t < 31.4; t += 0.05) { strike(eye, t, 0, true); most = Math.max(most, bright()); }
  expect(most).toBeGreaterThan(1);
  expect(most).toBeLessThan(7);
});

import * as THREE from 'three/webgpu';
import { rng } from '../world/noise';

/** Soft noise that repeats across n, 0..1. */
function cloudy(n: number, random: () => number, cells: number, octaves: number, billow = false): Float32Array {
  const out = new Float32Array(n * n);
  let total = 0;
  for (let o = 0, weight = 1; o < octaves; o++, cells *= 2, weight *= 0.52) {
    const values = Float32Array.from({ length: cells * cells }, random);
    total += weight;
    for (let r = 0; r < n; r++) {
      const v = (r / n) * cells, j = Math.floor(v), b = ease(v - j), low = j * cells, high = ((j + 1) % cells) * cells;
      for (let c = 0; c < n; c++) {
        const u = (c / n) * cells, i = Math.floor(u), a = ease(u - i), next = (i + 1) % cells;
        const x = (values[low + i]! * (1 - a) + values[low + next]! * a) * (1 - b) + (values[high + i]! * (1 - a) + values[high + next]! * a) * b;
        out[r * n + c]! += weight * (billow ? 1 - Math.abs(x * 2 - 1) : x);
      }
    }
  }
  return out.map((x) => x / total);
}
const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const step = (a: number, b: number, x: number) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

function finish(data: Uint8Array, n: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
/** Made once, however many things are drawn with it. */
const once = (make: (n: number) => THREE.DataTexture, usual: number) => {
  let made: THREE.DataTexture | undefined;
  return (n = usual) => (n === usual ? (made ??= make(n)) : make(n));
};
const byte = (v: number) => Math.min(Math.max(v, 0), 1) * 255;

/**
 * Water torn apart by its own fall, in a square that repeats. It falls along +v: every clump has a blunt head and sheds a ragged tail behind it.
 * Red: how much water. Green: threads and drops, much finer. Blue and alpha: the way the clumps lean, for light.
 */
export const tornWater = once((n) => {
  const random = rng(53), much = new Float32Array(n * n), threads = new Float32Array(n * n);
  const bell = () => (random() + random() + random() + random() - 2) * 0.87;
  const drop = (into: Float32Array, x: number, y: number, long: number, strength: number) => {
    const c = Math.floor(x), part = x - c;
    for (let k = 0; k < long; k++) {
      const row = (((Math.round(y - k) % n) + n) % n) * n, here = strength * (1 - k / long);
      into[row + (((c % n) + n) % n)]! += here * (1 - part);
      into[row + ((((c + 1) % n) + n) % n)]! += here * part;
    }
  };
  // Each clump is made of smaller ones, and those of drops: most of the water rides in the front, the rest is left behind and spreads
  const clump = (x: number, y: number, wide: number, long: number, level: number, strength: number) => {
    const count = level ? 9 : 34;
    for (let k = 0; k < count; k++) {
      const back = -Math.log(1 - random() * 0.97) * 0.36, side = bell() * (0.38 + 0.75 * Math.sqrt(back)) * (1 - 0.35 * Math.min(back, 1));
      const cx = x + side * wide, cy = y - back * long + Math.abs(side) * wide * -0.6, left = strength * Math.exp(-back * 0.9);
      if (level) clump(cx, cy, wide * (0.22 + random() * 0.3), long * (0.2 + random() * 0.3), level - 1, left);
      else drop(much, cx, cy, 2 + random() * 5, left);
    }
  };
  for (let k = 0; k < 34; k++) clump(random() * n, random() * n, 22 + random() ** 2 * 52, 80 + random() * 130, 2, 0.15 + random() * 0.2);
  for (let k = 0; k < 150; k++) clump(random() * n, random() * n, 7 + random() * 12, 30 + random() * 50, 1, 0.14 + random() * 0.24);
  for (let k = 0; k < 16000; k++) drop(threads, random() * n, random() * n, 3 + random() ** 3 * 26, 0.15 + random() ** 2 * 0.7);
  for (let i = 0; i < n * n; i++) {
    much[i] = 1 - Math.exp(-much[i]! * 1.15);
    threads[i] = 1 - Math.exp(-threads[i]! * 1.3);
  }
  const data = new Uint8Array(n * n * 4);
  const high = (r: number, c: number) => much[((r + n) % n) * n + ((c + n) % n)]!;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const i = r * n + c;
      let dx = 0, dy = 0;
      for (const reach of [2, 6]) {
        dx += high(r, c - reach) - high(r, c + reach);
        dy += high(r - reach, c) - high(r + reach, c);
      }
      data[i * 4] = byte(much[i]! * 0.96);
      data[i * 4 + 1] = byte(threads[i]!);
      data[i * 4 + 2] = byte(dx * 0.8 + 0.5);
      data[i * 4 + 3] = byte(dy * 0.8 + 0.5);
    }
  }
  return finish(data, n);
}, 512);

/** Drifting vapour that repeats. Red: billows. Green: torn wisps. Blue and alpha: the way the billows lean. */
export const vapour = once((n) => {
  const random = rng(59);
  const soft = cloudy(n, random, 3, 6), billows = cloudy(n, random, 4, 5, true), bend = cloudy(n, random, 5, 4);
  const at = (r: number, c: number) => ((r + n * 4) % n) * n + ((c + n * 4) % n);
  const much = new Float32Array(n * n), wisps = new Float32Array(n * n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const i = r * n + c, push = Math.round((bend[i]! - 0.5) * n * 0.22), drag = Math.round((soft[at(r + 37, c + 91)]! - 0.5) * n * 0.22);
      much[i] = step(0.18, 0.86, soft[at(r + push, c + drag)]! * 0.62 + billows[at(r + drag, c)]! * 0.42);
      wisps[i] = step(0.3, 0.78, billows[at(r + push * 2, c + drag * 2)]! * 0.7 + soft[i]! * 0.3);
    }
  }
  const data = new Uint8Array(n * n * 4);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const i = r * n + c;
      data[i * 4] = byte(much[i]!);
      data[i * 4 + 1] = byte(wisps[i]!);
      data[i * 4 + 2] = byte((much[at(r, c - 3)]! - much[at(r, c + 3)]!) * 1.6 + 0.5);
      data[i * 4 + 3] = byte((much[at(r - 3, c)]! - much[at(r + 3, c)]!) * 1.6 + 0.5);
    }
  }
  return finish(data, n);
}, 256);

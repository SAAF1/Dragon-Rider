import * as THREE from 'three/webgpu';
import { fract, screenCoordinate, texture, type float } from 'three/tsl';

type Float = ReturnType<typeof float>;
const SIZE = 128;

/**
 * Noise without clumps or lines: neighbours always differ, so what a few pictures' average leaves of it blurs away. Any other noise leaves stripes or stains.
 * Made by taking the coarse part out of plain noise and spreading the rest evenly again, several times over.
 */
export function blueNoise(size = SIZE, seed = 7): Float32Array {
  let state = seed;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
  const count = size * size, REACH = 4;
  let values = Float32Array.from({ length: count }, random);
  const weights = Array.from({ length: REACH * 2 + 1 }, (_, i) => Math.exp(-((i - REACH) ** 2) / (2 * 1.6 * 1.6)));
  const whole = weights.reduce((a, b) => a + b);
  const order = Uint32Array.from({ length: count }, (_, i) => i);
  for (let round = 0; round < 9; round++) {
    const across = new Float32Array(count), coarse = new Float32Array(count);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let k = -REACH; k <= REACH; k++) across[y * size + x]! += (values[y * size + ((x + k + size) % size)]! * weights[k + REACH]!) / whole;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let k = -REACH; k <= REACH; k++) coarse[y * size + x]! += (across[((y + k + size) % size) * size + x]! * weights[k + REACH]!) / whole;
    const fine = values.map((v, i) => v - coarse[i]!);
    order.sort((a, b) => fine[a]! - fine[b]!);
    values = new Float32Array(count);
    order.forEach((at, rank) => { values[at] = (rank + 0.5) / count; });
  }
  return values;
}

let tile: THREE.DataTexture | undefined;

/** Even noise over the screen, 0 to 1. Every pixel steps through an even series of its own from picture to picture. offset: another set of the same. */
export function evenNoise(frame: THREE.Node<'float'>, offset = 0, step = 0.6180339): Float {
  if (!tile) {
    tile = new THREE.DataTexture(Uint8Array.from(blueNoise(), (v) => v * 256), SIZE, SIZE, THREE.RedFormat);
    tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
    tile.needsUpdate = true;
  }
  return fract(texture(tile, screenCoordinate.xy.add(offset).div(SIZE)).level(0 as never).r.add(frame.mul(step))) as unknown as Float;
}

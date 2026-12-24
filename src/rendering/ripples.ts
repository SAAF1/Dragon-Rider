import * as THREE from 'three/webgpu';
import { rng } from '../world/noise';

/** Slopes in the ripple texture run from minus to plus this. */
export const SLOPE_RANGE = 0.8;

/** In-place inverse Fourier transform of one line of n complex numbers, n a power of two. */
function transform(re: Float32Array, im: Float32Array, n: number): void {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = (2 * Math.PI) / len;
    for (let k = 0; k < half; k++) {
      const c = Math.cos(step * k), s = Math.sin(step * k);
      for (let i = k; i < n; i += len) {
        const j = i + half;
        const x = re[j]! * c - im[j]! * s, y = re[j]! * s + im[j]! * c;
        re[j] = re[i]! - x; im[j] = im[i]! - y;
        re[i] = re[i]! + x; im[i] = im[i]! + y;
      }
    }
  }
}

function transform2(re: Float32Array, im: Float32Array, n: number): void {
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let r = 0; r < n; r++) transform(re.subarray(r * n, r * n + n), im.subarray(r * n, r * n + n), n);
  for (let c = 0; c < n; c++) {
    for (let r = 0; r < n; r++) { a[r] = re[r * n + c]!; b[r] = im[r * n + c]!; }
    transform(a, b, n);
    for (let r = 0; r < n; r++) { re[r * n + c] = a[r]!; im[r * n + c] = b[r]!; }
  }
}

/**
 * A square of wind-blown sea that repeats without a seam, from a Phillips spectrum: random waves with the mix of
 * lengths and directions that wind makes. The wind blows along +u.
 * waves: how many of the longest ones fit across. The more, the less often the eye meets the same one again.
 * Red and green: slope along u and v. Blue: how tightly a crest folds, where white caps form. Alpha: a net of foam.
 */
export function rippleTexture(n = 512, waves = 3.2): THREE.DataTexture {
  const random = rng(97);
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const fields = Array.from({ length: 3 }, () => [new Float32Array(n * n), new Float32Array(n * n)] as const);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const kx = c < n / 2 ? c : c - n, kz = r < n / 2 ? r : r - n;
      const k = Math.hypot(kx, kz);
      if (k < 1) continue;
      const along = kx / k;
      const size = Math.sqrt(Math.exp(-((waves / k) ** 2)) / k ** 4 * (0.12 + along * along) * (along < 0 ? 0.25 : 1)) * Math.exp(-((k / (n * 0.3)) ** 2));
      const re = normal() * size, im = normal() * size;
      const at = r * n + c;
      // Two real fields fit in each complex one: a + ib. First the slopes, then how the sideways pull changes along each axis.
      const put = ([fr, fi]: readonly [Float32Array, Float32Array], ar: number, ai: number, br: number, bi: number) => {
        // Only the real part of each field is wanted, so keep the half of the spectrum that makes it real.
        const mirror = ((n - r) % n) * n + ((n - c) % n);
        fr[at] = fr[at]! + ar - bi; fi[at] = fi[at]! + ai + br;
        fr[mirror] = fr[mirror]! + ar + bi; fi[mirror] = fi[mirror]! - ai + br;
      };
      put(fields[0]!, -kx * im, kx * re, -kz * im, kz * re);
      const pull = (x: number) => x / k;
      put(fields[1]!, pull(kx * kx) * re, pull(kx * kx) * im, pull(kz * kz) * re, pull(kz * kz) * im);
      put(fields[2]!, pull(kx * kz) * re, pull(kx * kz) * im, 0, 0);
    }
  }
  for (const [re, im] of fields) transform2(re, im, n);
  const [[sx, sz], [xx, zz], [xz]] = fields as unknown as [[Float32Array, Float32Array], [Float32Array, Float32Array], [Float32Array, Float32Array]];
  let power = 0;
  for (let i = 0; i < n * n; i++) power += sx[i]! ** 2 + sz[i]! ** 2;
  const unit = 0.2 / Math.sqrt(power / (n * n)); // the typical slope of a breezy sea
  const lace = foamNet(n, random);

  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    // Water bunches up at the crests, which makes them sharp and the troughs wide.
    const a = 1 - xx[i]! * unit * 1.1, b = 1 - zz[i]! * unit * 1.1, c = xz[i]! * unit * 1.1;
    const fold = 1 - (a * b - c * c);
    const byte = (v: number) => Math.min(Math.max(v, 0), 1) * 255;
    data[i * 4] = byte(((sx[i]! * unit) / Math.max(a, 0.45)) / SLOPE_RANGE / 2 + 0.5);
    data[i * 4 + 1] = byte(((sz[i]! * unit) / Math.max(b, 0.45)) / SLOPE_RANGE / 2 + 0.5);
    data[i * 4 + 2] = byte(fold * 0.8 + 0.3);
    data[i * 4 + 3] = byte(lace[i]!);
  }
  const texture = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Foam gathers along the edges between bubbles of clear water, in large meshes with smaller ones inside them. Bright along the net, dark inside each cell:
 * a high threshold leaves torn threads, a low one a white sheet with holes in it.
 */
function foamNet(n: number, random: () => number): Float32Array {
  const out = new Float32Array(n * n);
  // Slow bends that repeat with the square, so no cell is a neat polygon
  const bends = Array.from({ length: 14 }, (_, i) => {
    const size = 1 + (i % 7), turn = random() * Math.PI * 2;
    return { u: Math.round(Math.cos(turn) * size), v: Math.round(Math.sin(turn) * size), phase: random() * 7, push: 0.034 / (0.6 + size * 0.62), way: random() * Math.PI * 2 };
  });
  const patch = new Float32Array(n * n), du = new Float32Array(n * n), dv = new Float32Array(n * n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const i = r * n + c;
      for (const b of bends) {
        const wave = Math.sin(2 * Math.PI * ((b.u * c + b.v * r) / n) + b.phase);
        du[i]! += wave * b.push * Math.cos(b.way);
        dv[i]! += wave * b.push * Math.sin(b.way);
        patch[i]! += wave / bends.length;
      }
    }
  }
  for (const [cells, share, width] of [[7, 0.46, 0.34], [19, 0.34, 0.5], [47, 0.2, 0.75]] as const) {
    const seeds = Float32Array.from({ length: cells * cells * 3 }, random);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const i = r * n + c, u = (c / n + du[i]!) * cells, v = (r / n + dv[i]!) * cells;
        const iu = Math.floor(u), iv = Math.floor(v);
        let first = 9, second = 9, full = 0;
        for (let q = -1; q <= 1; q++) {
          for (let p = -1; p <= 1; p++) {
            const at = ((((iv + q) % cells) + cells) % cells) * cells + ((((iu + p) % cells) + cells) % cells);
            const d = Math.hypot(iu + p + seeds[at * 3]! - u, iv + q + seeds[at * 3 + 1]! - v);
            if (d < first) { second = first; first = d; full = seeds[at * 3 + 2]!; } else if (d < second) second = d;
          }
        }
        // Some cells are still full of small bubbles
        const edge = Math.max(0, 1 - (second - first) / width);
        out[i]! += share * Math.max(edge * edge * (3 - 2 * edge), full > 0.72 ? 0.62 : 0);
      }
    }
  }
  return out.map((v, i) => v * (0.86 + patch[i]! * 0.9));
}

import { directions } from './harmonics';

/** A box of cells over the world. low is a corner in metres. */
export interface Grid { low: [number, number, number]; cell: number; size: [number, number, number] }

/** Solid things as triangles: nine numbers each. */
export type Triangles = Float32Array;

const count = (g: Grid) => g.size[0] * g.size[1] * g.size[2];

/** How much of each cell is rock, at several sizes: every level has cells twice as wide as the one before. */
export interface Rock { grid: Grid; levels: { fill: Uint8Array; size: [number, number, number]; cell: number }[] }

/** Mark every cell that a triangle passes through, then fill what they enclose. */
export function buildRock(triangles: Triangles, grid: Grid): Rock {
  const { low, cell, size } = grid, [nx, ny, nz] = size;
  const fill = new Uint8Array(count(grid));
  const at = (x: number, y: number, z: number) => (z * ny + y) * nx + x;
  for (let t = 0; t < triangles.length; t += 9) {
    const a = triangles.subarray(t, t + 3), b = triangles.subarray(t + 3, t + 6), c = triangles.subarray(t + 6, t + 9);
    const long = Math.max(Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!), Math.hypot(c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!), Math.hypot(c[0]! - b[0]!, c[1]! - b[1]!, c[2]! - b[2]!));
    const cuts = Math.max(1, Math.ceil((long / cell) * 1.5));
    for (let i = 0; i <= cuts; i++) {
      for (let j = 0; j <= cuts - i; j++) {
        const u = i / cuts, v = j / cuts;
        const x = Math.floor((a[0]! + (b[0]! - a[0]!) * u + (c[0]! - a[0]!) * v - low[0]) / cell);
        const y = Math.floor((a[1]! + (b[1]! - a[1]!) * u + (c[1]! - a[1]!) * v - low[1]) / cell);
        const z = Math.floor((a[2]! + (b[2]! - a[2]!) * u + (c[2]! - a[2]!) * v - low[2]) / cell);
        if (x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz) fill[at(x, y, z)] = 255;
      }
    }
  }
  // Air is whatever can be reached from the box's edge. The rest is inside rock.
  const air = new Uint8Array(fill.length), queue = new Int32Array(fill.length);
  let head = 0, tail = 0;
  const visit = (x: number, y: number, z: number) => {
    if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) return;
    const i = at(x, y, z);
    if (air[i] || fill[i]) return;
    air[i] = 1;
    queue[tail++] = i;
  };
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) if (!x || !y || !z || x === nx - 1 || y === ny - 1 || z === nz - 1) visit(x, y, z);
  while (head < tail) {
    const i = queue[head++]!, x = i % nx, y = Math.floor(i / nx) % ny, z = Math.floor(i / (nx * ny));
    visit(x - 1, y, z); visit(x + 1, y, z); visit(x, y - 1, z); visit(x, y + 1, z); visit(x, y, z - 1); visit(x, y, z + 1);
  }
  for (let i = 0; i < fill.length; i++) if (!air[i]) fill[i] = 255;

  const levels: Rock['levels'] = [{ fill, size, cell }];
  for (let n = 1; n < 5; n++) {
    const from = levels[n - 1]!, [fx, fy, fz] = from.size;
    const to: [number, number, number] = [Math.ceil(fx / 2), Math.ceil(fy / 2), Math.ceil(fz / 2)];
    const sums = new Uint16Array(to[0] * to[1] * to[2]);
    for (let z = 0; z < fz; z++) for (let y = 0; y < fy; y++) for (let x = 0; x < fx; x++) sums[((z >> 1) * to[1] + (y >> 1)) * to[0] + (x >> 1)]! += from.fill[(z * fy + y) * fx + x]!;
    levels.push({ fill: Uint8Array.from(sums, (s) => s >> 3), size: to, cell: from.cell * 2 });
  }
  return { grid, levels };
}

/** Share of light that gets through from far away to a point, arriving along a direction. Looks at wider cells the further it goes. */
function through(rock: Rock, x: number, y: number, z: number, d: readonly number[], widening: number, end: number): number {
  const { low, cell } = rock.grid;
  let clear = 1, t = cell * 1.1;
  while (t < end) {
    const wide = Math.max(t * widening, cell), n = Math.min(Math.max(Math.round(Math.log2(wide / cell)), 0), rock.levels.length - 1);
    const { fill, size, cell: c } = rock.levels[n]!;
    const i = Math.floor((x + d[0]! * t - low[0]) / c), j = Math.floor((y + d[1]! * t - low[1]) / c), k = Math.floor((z + d[2]! * t - low[2]) / c);
    if (i < 0 || j < 0 || k < 0 || i >= size[0] || j >= size[1] || k >= size[2]) break;
    clear *= 1 - fill[(k * size[1] + j) * size[0] + i]! / 255;
    if (clear < 0.02) return 0;
    t += c;
  }
  return clear;
}

/** Cells inside rock know nothing, so give them what their neighbours see: surfaces read a blend of both. */
function spread(cells: Uint8Array, channels: number, known: Uint8Array, [nx, ny, nz]: [number, number, number]): void {
  for (let pass = 0; pass < 2; pass++) {
    const fresh: number[] = [];
    for (let i = 0; i < known.length; i++) {
      if (known[i]) continue;
      const x = i % nx, y = Math.floor(i / nx) % ny, z = Math.floor(i / (nx * ny));
      const sum = [0, 0, 0, 0];
      let found = 0;
      for (const [dx, dy, dz] of [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]] as const) {
        const a = x + dx, b = y + dy, c = z + dz;
        if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) continue;
        const j = (c * ny + b) * nx + a;
        if (!known[j]) continue;
        for (let k = 0; k < channels; k++) sum[k]! += cells[j * channels + k]!;
        found++;
      }
      if (!found) continue;
      for (let k = 0; k < channels; k++) cells[i * channels + k] = sum[k]! / found;
      fresh.push(i);
    }
    for (const i of fresh) known[i] = 1;
  }
}

function forEachCell(rock: Rock, grid: Grid, channels: number, measure: (x: number, y: number, z: number, at: number) => void, cells: Uint8Array): void {
  const { low, cell, size } = grid, known = new Uint8Array(count(grid)), inner = rock.levels[Math.round(Math.log2(cell / rock.grid.cell))]!;
  for (let i = 0; i < known.length; i++) {
    const a = i % size[0], b = Math.floor(i / size[0]) % size[1], c = Math.floor(i / (size[0] * size[1]));
    const x = low[0] + (a + 0.5) * cell, y = low[1] + (b + 0.5) * cell, z = low[2] + (c + 0.5) * cell;
    const [p, q, r] = [x, y, z].map((v, k) => Math.floor((v - rock.grid.low[k]!) / inner.cell)) as [number, number, number];
    if ((inner.fill[(r * inner.size[1] + q) * inner.size[0] + p] ?? 0) > 170) continue;
    known[i] = 1;
    measure(x, y, z, i * channels);
  }
  spread(cells, channels, known, size);
}

/**
 * For every cell, how much of its surroundings is open sky or sea, and on which side. RGB: twice the way the openness leans, shifted to 0..255.
 * A: the open share. A surface facing n sees A + 2/3 (lean . n) of the open world.
 */
export function measureOpenness(rock: Rock, grid: Grid, rays = 32): Uint8Array {
  const cells = new Uint8Array(count(grid) * 4), ways = directions(rays);
  forEachCell(rock, grid, 4, (x, y, z, at) => {
    let open = 0, lx = 0, ly = 0, lz = 0;
    for (const d of ways) {
      const clear = through(rock, x, y, z, d, 0.36, 1600);
      open += clear; lx += clear * d[0]; ly += clear * d[1]; lz += clear * d[2];
    }
    const lean = (v: number) => Math.round(Math.min(Math.max((3 * v) / rays, -1), 1) * 127 + 128);
    cells[at] = lean(lx); cells[at + 1] = lean(ly); cells[at + 2] = lean(lz); cells[at + 3] = Math.round((open / rays) * 255);
  }, cells);
  return cells;
}

/** For every cell, the share of the sun that reaches it past the rocks. */
export function measureSun(rock: Rock, grid: Grid, sun: readonly [number, number, number]): Uint8Array {
  const cells = new Uint8Array(count(grid));
  forEachCell(rock, grid, 1, (x, y, z, at) => { cells[at] = Math.round(through(rock, x, y, z, sun, 0.05, 5000) * 255); }, cells);
  return cells;
}

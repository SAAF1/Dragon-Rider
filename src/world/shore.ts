import type * as THREE from 'three/webgpu';

/** Where rock meets the sea: for each cell of a square map, metres to the nearest rock, and how tall that rock stands. */
export interface Shore {
  /** Middle of the map (x, z) and the length of its side, in metres. */
  centre: [number, number];
  span: number;
  size: number;
  /** Distance and height, one pair per cell. */
  cells: Float32Array;
  /** Pieces of the waterline: x and z of both ends. Open water is on the side of (-dz, dx). */
  line: Float32Array;
}

/** Nothing further from a rock than this needs to know how far. */
export const SHORE_REACH = 260;

/** The waterline of one mesh: every triangle that crosses the height `level`, cut there. */
function waterline(mesh: THREE.InstancedMesh, level: number, out: { line: number[]; tops: number[] }): void {
  const pos = mesh.geometry.attributes.position!.array, index = mesh.geometry.index!.array;
  const count = pos.length / 3;
  const x = new Float32Array(count), y = new Float32Array(count), z = new Float32Array(count);
  for (let i = 0; i < mesh.count; i++) {
    const m = mesh.instanceMatrix.array.subarray(i * 16, i * 16 + 16);
    let low = Infinity, top = -Infinity;
    for (let v = 0; v < count; v++) {
      const a = pos[v * 3]!, b = pos[v * 3 + 1]!, c = pos[v * 3 + 2]!;
      x[v] = m[0]! * a + m[4]! * b + m[8]! * c + m[12]!;
      y[v] = m[1]! * a + m[5]! * b + m[9]! * c + m[13]!;
      z[v] = m[2]! * a + m[6]! * b + m[10]! * c + m[14]!;
      low = Math.min(low, y[v]!);
      top = Math.max(top, y[v]!);
    }
    if (low > level || top < level) continue;
    for (let t = 0; t < index.length; t += 3) {
      let found = 0, ax = 0, az = 0, bx = 0, bz = 0;
      for (let k = 0; k < 3; k++) {
        const p = index[t + k]!, q = index[t + ((k + 1) % 3)]!;
        const up = y[p]! - level, uq = y[q]! - level;
        if (up < 0 === uq < 0) continue;
        const s = up / (up - uq);
        const cx = x[p]! + (x[q]! - x[p]!) * s, cz = z[p]! + (z[q]! - z[p]!) * s;
        // Start where the triangle's outline dips below the water, so that every piece runs the same way round the rock.
        if (up < 0) { bx = cx; bz = cz; } else { ax = cx; az = cz; }
        found++;
      }
      if (found !== 2) continue;
      out.line.push(ax, az, bx, bz);
      out.tops.push(top);
    }
  }
}

export function findShore(rocks: THREE.InstancedMesh[], size = 1024, level = 0.3): Shore {
  const found = { line: [] as number[], tops: [] as number[] };
  for (const rock of rocks) waterline(rock, level, found);
  const line = new Float32Array(found.line);
  const cells = new Float32Array(size * size * 2);
  for (let i = 0; i < cells.length; i += 2) cells[i] = SHORE_REACH;
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < line.length; i += 2) {
    x0 = Math.min(x0, line[i]!); x1 = Math.max(x1, line[i]!);
    z0 = Math.min(z0, line[i + 1]!); z1 = Math.max(z1, line[i + 1]!);
  }
  if (!line.length) return { centre: [0, 0], span: 1, size, cells, line };
  const centre: [number, number] = [(x0 + x1) / 2, (z0 + z1) / 2];
  const span = Math.max(x1 - x0, z1 - z0) + SHORE_REACH * 2;
  const cell = span / size, left = centre[0] - span / 2, back = centre[1] - span / 2;

  const nearest = new Int32Array(size * size).fill(-1);
  const best = new Float32Array(size * size).fill(SHORE_REACH ** 2);
  const offer = (col: number, row: number, piece: number): void => {
    if (piece < 0) return;
    const i = piece * 4;
    const ax = line[i]!, az = line[i + 1]!, bx = line[i + 2]! - ax, bz = line[i + 3]! - az;
    const px = left + (col + 0.5) * cell - ax, pz = back + (row + 0.5) * cell - az;
    const s = Math.min(Math.max((px * bx + pz * bz) / (bx * bx + bz * bz + 1e-9), 0), 1);
    const d = (px - bx * s) ** 2 + (pz - bz * s) ** 2;
    const at = row * size + col;
    if (d < best[at]!) {
      best[at] = d;
      nearest[at] = piece;
    }
  };
  for (let piece = 0; piece * 4 < line.length; piece++) {
    const i = piece * 4;
    const at = (v: number, start: number) => Math.floor((v - start) / cell);
    const [c0, c1] = [at(line[i]!, left), at(line[i + 2]!, left)].sort((a, b) => a - b) as [number, number];
    const [r0, r1] = [at(line[i + 1]!, back), at(line[i + 3]!, back)].sort((a, b) => a - b) as [number, number];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) offer(c, r, piece);
  }
  // Each cell asks its neighbours which piece is nearest to them. One sweep down and one back up reach everywhere.
  for (const step of [1, -1]) {
    const first = step > 0 ? 0 : size - 1;
    for (let r = first; r >= 0 && r < size; r += step) {
      const before = r - step;
      if (before >= 0 && before < size) {
        for (let c = 0; c < size; c++) {
          for (let k = Math.max(c - 1, 0); k <= Math.min(c + 1, size - 1); k++) offer(c, r, nearest[before * size + k]!);
        }
      }
      for (let c = 1; c < size; c++) offer(c, r, nearest[r * size + c - 1]!);
      for (let c = size - 2; c >= 0; c--) offer(c, r, nearest[r * size + c + 1]!);
    }
  }
  for (let i = 0; i < best.length; i++) {
    cells[i * 2] = Math.sqrt(best[i]!);
    cells[i * 2 + 1] = nearest[i]! < 0 ? 0 : found.tops[nearest[i]!]!;
  }
  return { centre, span, size, cells, line };
}

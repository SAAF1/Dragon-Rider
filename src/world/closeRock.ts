import * as THREE from 'three/webgpu';
import type { Footprint } from './terrainMeadow';
import { THRIFT } from './thrift';
import { facingOf, Gaze, turnedAway, type Facing } from './gaze';
import { hollowRound, type RockInstance, type RockLods } from './terrainRocks';

/** Metres of cliff that one repeat of the scan covers up close, and metres between its deepest crack and its highest block. */
export const CLOSE_TILE = 17;
const DEPTH = 1.5;
/** The same scan once more on top, this much smaller and flatter: the stones that the big blocks are broken into. */
export const CHIP = 3.7;
const CHIP_DEPTH = 0.34;
/** The scan's height map: this many samples each way. */
export const HEIGHTS = 512;
/** Rock is cut into cells this wide. The ones within REACH of the camera are rebuilt from finer triangles. */
const CELL = 12;
export const CLOSE_REACH = 125;
/** Longest triangle edge next to the camera and further out, and where each takes over from the one before. */
const EDGES = [0.2, 0.45, 1, 1.9] as const, HAND_OVER = [3.5, 22, 52] as const;
/** Room for this many corners in all, and at most this many in one cell. An arm's length from a wall, stones of half a metre are flat faces that fill the
 * picture, so the cells right beside the camera get more. */
const ROOM = 108_000, CELL_ROOM = [7000, 2600, 2600, 2600] as const;
/** x y z, normal, uv, colour, turn, rise, lay. */
const STRIDE = 18;
/** Milliseconds of building in one frame, so that flying past a cliff never makes the picture stall. */
const PATIENCE = 2.5;

export interface Shell { points: Float32Array; normals: Float32Array; uv: Float32Array; colour: Float32Array; index: Uint32Array; /** Metres that the surface should be rounder at each corner than the coarse face it lies in. */ swell: Float32Array }
/** Coarse triangles with longer edges than this are cut up before they are sorted into cells. A cliff has some of thirty metres. */
const PIECE = 6;
interface Cell { rock: Rock; centre: THREE.Vector3; radius: number; triangles: Uint32Array; /** Where its corners start in the buffer, or -1. */ start: number; level: number; vertices: number; faces: Uint32Array | undefined; prints: Near[] | undefined; seen: boolean; facing: Facing }
interface Rock { formation: Formation; instance: RockInstance; shell?: Shell; cells?: Cell[]; /** How far blocks may stand out: little on small rocks. */ relief: number }
interface Formation { source: THREE.BufferGeometry; geometry: THREE.BufferGeometry; index: THREE.BufferAttribute; mesh: THREE.Mesh; cells: Set<Cell>; changed: boolean }
export interface Near { print: Footprint; centre: THREE.Vector3; radius: number }

/** How far the scanned cliff stands out at a place, 0..1. Matches triplanar() in terrainMaterials.ts, with weights from the smooth normal. */
export function heightAt(map: Uint8Array, x: number, y: number, z: number, nx: number, ny: number, nz: number, tile = CLOSE_TILE): number {
  const read = (u: number, v: number) => {
    const p = (u / tile) * HEIGHTS - 0.5, q = (v / tile) * HEIGHTS - 0.5, i = Math.floor(p), j = Math.floor(q), a = p - i, b = q - j;
    const m = HEIGHTS - 1, top = (j & m) * HEIGHTS, low = ((j + 1) & m) * HEIGHTS, left = i & m, right = (i + 1) & m;
    return (map[top + left]! * (1 - a) + map[top + right]! * a) * (1 - b) + (map[low + left]! * (1 - a) + map[low + right]! * a) * b;
  };
  const wx = Math.abs(nx) ** 5, wy = Math.abs(ny) ** 5, wz = Math.abs(nz) ** 5, all = wx + wy + wz;
  let sum = 0;
  if (wx > all * 0.01) sum += read(z, -y) * wx;
  if (wy > all * 0.01) sum += read(x, z) * wy;
  if (wz > all * 0.01) sum += read(x, -y) * wz;
  return sum / all / 255;
}

/** Rock with a normal that points higher than this is left to the grass. */
export const CLOSE_ROCK_BELOW = 0.78;
const SKIN = 0.03;

/** How far blocks may stand out of a rock of this size. */
export const reliefOf = (matrix: THREE.Matrix4): number => Math.min(matrix.getMaxScaleOnAxis() * 3.5, 1);

/** How far the finished surface stands above the coarse one, for whatever has to stand on it. */
export function closeRise(map: Uint8Array, x: number, y: number, z: number, nx: number, ny: number, nz: number, relief: number, prints: readonly Footprint[], /** Metres that the coarse surface should be rounder here. */ bulge = 0): number {
  let rise = (heightAt(map, x, y, z, nx, ny, nz) * DEPTH + heightAt(map, x, y, z, nx, ny, nz, CLOSE_TILE / CHIP) * CHIP_DEPTH + bulge) * relief * smooth(CLOSE_ROCK_BELOW, 0.5, ny);
  for (const { inverse, low, high } of prints) {
    q.set(x, y, z).applyMatrix4(inverse);
    rise *= smooth(0.3, 2.8, Math.hypot(Math.max(low.x - q.x, 0, q.x - high.x), Math.max(low.y - q.y, 0, q.y - high.y), Math.max(low.z - q.z, 0, q.z - high.z)));
  }
  return rise + SKIN;
}

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(Math.max((v - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const v = new THREE.Vector3(), q = new THREE.Vector3(), flat = new THREE.Vector3(), side = new THREE.Vector3();

/** How far a face should bulge at a place, to be as round as the normals at its corners say. */
function bulging(points: Float32Array, normals: Float32Array, a: number, b: number, c: number, wa: number, wb: number, wc: number, x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  let bulge = 0;
  for (let corner = 0; corner < 3; corner++) {
    const o = (corner ? (corner > 1 ? c : b) : a) * 3, share = corner ? (corner > 1 ? wc : wb) : wa, mx = normals[o]!, my = normals[o + 1]!, mz = normals[o + 2]!;
    bulge += share * ((points[o]! - x) * mx + (points[o + 1]! - y) * my + (points[o + 2]! - z) * mz) * (mx * nx + my * ny + mz * nz);
  }
  return bulge;
}

/** Cut the largest triangles into smaller ones that lie in the same planes, so that detail can be spent where the camera is and not on a whole face. */
export function shatter(shell: Shell, longest = PIECE): Shell {
  const { points, normals, uv, colour, index } = shell, extra = { points: [] as number[], normals: [] as number[], uv: [] as number[], colour: [] as number[], swell: [] as number[] }, out: number[] = [];
  const first = points.length / 3, span = (i: number, j: number) => Math.hypot(points[i * 3]! - points[j * 3]!, points[i * 3 + 1]! - points[j * 3 + 1]!, points[i * 3 + 2]! - points[j * 3 + 2]!);
  const steps = (length: number) => 2 ** Math.min(Math.max(Math.ceil(Math.log2(length / longest)), 0), 4);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t]!, index[t + 1]!, index[t + 2]!], [ab, bc, ca] = [steps(span(a, b)), steps(span(b, c)), steps(span(c, a))], n = Math.max(ab, bc, ca);
    if (n === 1) {
      out.push(a, b, c);
      continue;
    }
    const start = first + extra.swell.length, row = (i: number) => start + i * (n + 1) - (i * (i - 1)) / 2;
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n - i; j++) {
        // As in build(): both sides of an edge cut it at the same places
        let wb = j / n, wc = i / n;
        if (i === 0) wb = Math.round(wb * ab) / ab;
        else if (j === 0) wc = Math.round(wc * ca) / ca;
        else if (i + j === n) [wb, wc] = [1 - Math.round(wc * bc) / bc, Math.round(wc * bc) / bc];
        const wa = 1 - wb - wc, mix = (from: Float32Array, size: number, m: number) => from[a * size + m]! * wa + from[b * size + m]! * wb + from[c * size + m]! * wc;
        const [x, y, z] = [mix(points, 3, 0), mix(points, 3, 1), mix(points, 3, 2)], [nx, ny, nz] = [mix(normals, 3, 0), mix(normals, 3, 1), mix(normals, 3, 2)], l = 1 / (Math.hypot(nx, ny, nz) || 1);
        extra.points.push(x, y, z);
        extra.normals.push(nx * l, ny * l, nz * l);
        extra.uv.push(mix(uv, 2, 0), mix(uv, 2, 1));
        extra.colour.push(mix(colour, 3, 0), mix(colour, 3, 1), mix(colour, 3, 2));
        extra.swell.push(bulging(points, normals, a, b, c, wa, wb, wc, x, y, z, nx * l, ny * l, nz * l));
      }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) {
      const p = row(i) + j, up = row(i + 1) + j;
      out.push(p, p + 1, up);
      if (j < n - i - 1) out.push(p + 1, up + 1, up);
    }
  }
  const join = (own: Float32Array, more: number[]) => { const all = new Float32Array(own.length + more.length); all.set(own); all.set(more, own.length); return all; };
  return { points: join(points, extra.points), normals: join(normals, extra.normals), uv: join(uv, extra.uv), colour: join(colour, extra.colour), swell: join(shell.swell, extra.swell), index: Uint32Array.from(out) };
}

/** Add the way that a triangle of the finished surface looks to what its corners know of it, by its size. */
function lean(out: Float32Array, a: number, b: number, c: number): void {
  const at = (i: number, into: THREE.Vector3) => {
    const k = i * STRIDE, rise = out[k + 14]!;
    return into.set(out[k]! + out[k + 3]! * rise, out[k + 1]! + out[k + 4]! * rise, out[k + 2]! + out[k + 5]! * rise);
  };
  at(a, v);
  at(c, side).sub(v);
  at(b, flat).sub(v).cross(side);
  for (const i of [a, b, c]) {
    const k = i * STRIDE + 15;
    out[k]! += flat.x; out[k + 1]! += flat.y; out[k + 2]! += flat.z;
  }
}

/** Real relief for whatever rock is near the camera. Seen from afar the formations are coarse; close by, this grows blocks, ledges and cracks out of them. */
export class CloseRock extends THREE.Group {
  private readonly rocks: Rock[] = [];
  private readonly formations: Formation[] = [];
  private readonly buffer = new THREE.InterleavedBuffer(new Float32Array(ROOM * STRIDE), STRIDE).setUsage(THREE.DynamicDrawUsage);
  private readonly space = new Space(ROOM);
  private readonly shown = new Set<Cell>();
  private readonly at = new THREE.Vector3(Infinity, 0, 0);
  private busy = true;
  /** The part of its usual triangles that it was last built for. */
  private share = 1;
  private readonly gaze = new Gaze();
  private settled = false;
  private frames = 0;

  constructor(lods: readonly RockLods[], private readonly heights: Uint8Array, private readonly prints: readonly Near[]) {
    super();
    for (const rock of lods) {
      const source = (rock.children[0] as THREE.InstancedMesh).geometry, geometry = new THREE.BufferGeometry();
      let offset = 0;
      for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['turn', 3], ['rise', 1], ['lay', 3]] as const) {
        geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, size, offset));
        offset += size;
      }
      const index = new THREE.BufferAttribute(new Uint32Array(3), 1);
      geometry.setIndex(index);
      geometry.setDrawRange(0, 0);
      const mesh = new THREE.Mesh(geometry, rock.closeMaterial);
      const formation: Formation = { source, geometry, index, mesh, cells: new Set(), changed: false };
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      this.add(mesh);
      this.formations.push(formation);
      for (const instance of rock.instances) this.rocks.push({ formation, instance, relief: 1 });
    }
  }

  update(camera: THREE.Camera): void {
    this.gather(camera.position);
    this.look(camera);
    for (const formation of this.formations) {
      if (formation.changed) join(formation);
      // Empty ones stay in for the first frames, so that every shader is ready before it is needed
      formation.mesh.visible = this.frames < 3 || formation.geometry.drawRange.count > 0;
    }
    this.frames++;
  }

  /** Leave out what lies outside the picture. Looks again once the camera has turned or moved a little, and leaves a margin for that. */
  private look(camera: THREE.Camera): void {
    if (!this.gaze.moved(camera) && this.settled) return;
    this.settled = true;
    for (const cell of this.shown) {
      // Blocks stand out of the coarse face at all angles, so it must be turned well away before none of them can be seen
      const seen = this.gaze.sees(cell.centre, cell.radius + 1.6) && !turnedAway(cell.facing, cell.centre, cell.radius + 1.6, this.gaze.eye, 0.35);
      if (seen === cell.seen) continue;
      cell.seen = seen;
      cell.rock.formation.changed = true;
    }
  }

  private gather(eye: THREE.Vector3): void {
    const moved = eye.distanceTo(this.at);
    if (moved < 1.5 && !this.busy && Math.abs(THRIFT.share - this.share) < 0.12) return;
    this.share = THRIFT.share;
    // After a cut to another place everything is built at once
    const until = moved > 40 ? Infinity : performance.now() + PATIENCE;
    this.at.copy(eye);
    this.busy = false;

    const near: { cell: Cell; far: number }[] = [];
    const hollow = hollowRound(eye, this.rocks.map((r) => r.instance));
    for (const rock of this.rocks) {
      if (hollow && rock.instance !== hollow) continue;
      if (rock.instance.centre.distanceTo(eye) > rock.instance.radius + CLOSE_REACH) continue;
      if (!rock.cells) {
        if (performance.now() > until) {
          this.busy = true;
          continue;
        }
        cut(rock);
      }
      for (const cell of rock.cells!) {
        const far = cell.centre.distanceTo(eye) - cell.radius;
        if (far < CLOSE_REACH) near.push({ cell, far });
      }
    }
    near.sort((a, b) => a.far - b.far);
    const wanted = new Set(near.map((n) => n.cell));
    for (const cell of this.shown) if (!wanted.has(cell)) this.drop(cell);
    for (const { cell, far } of near) {
      // A little give, so that hovering at the border does not rebuild it over and over
      const inside = (k: 0 | 1 | 2) => far < HAND_OVER[k] * this.share + (cell.level >= 0 && cell.level <= k ? (k ? 5 : 1.5) : 0);
      const level = inside(0) ? 0 : inside(1) ? 1 : inside(2) ? 2 : 3;
      if (cell.level === level) continue;
      if (performance.now() > until) {
        this.busy = true;
        break;
      }
      if (cell.level >= 0) this.drop(cell);
      // When it is full the furthest go without
      let built = this.build(cell, level);
      while (!built && near.at(-1)!.cell !== cell) {
        const last = near.pop()!.cell;
        if (last.level < 0) continue;
        this.drop(last);
        built = this.build(cell, level);
      }
      if (!built) break;
      this.shown.add(cell);
      cell.rock.formation.cells.add(cell);
      cell.rock.formation.changed = true;
      this.settled = false;
    }
  }

  private drop(cell: Cell): void {
    this.space.give(cell.start, cell.vertices);
    this.shown.delete(cell);
    cell.start = cell.level = -1;
    cell.rock.formation.cells.delete(cell);
    cell.rock.formation.changed = true;
  }

  /** Cut each triangle of a cell into smaller ones, and work out how far every corner stands out. False when there is no room left. */
  private build(cell: Cell, level: number): boolean {
    const { points, normals, uv, colour, index, swell } = cell.rock.shell!, { turn } = cell.rock.instance;
    const out = this.buffer.array as Float32Array, faces: number[] = [];
    cell.prints ??= this.prints.filter((p) => p.centre.distanceTo(cell.centre) < p.radius + cell.radius + 3);
    const prints = cell.prints.map((p) => p.print);
    let used = 0, corners = 0;
    const span = (i: number, j: number) => Math.hypot(points[i * 3]! - points[j * 3]!, points[i * 3 + 1]! - points[j * 3 + 1]!, points[i * 3 + 2]! - points[j * 3 + 2]!);
    // Edges are cut into halves, quarters and so on by their length alone, so neighbours always agree along the one they share
    let edge: number = EDGES[level]!;
    const steps = (length: number) => 2 ** Math.min(Math.max(Math.ceil(Math.log2(length / edge)), 0), 5);
    const plan = () => {
      corners = 0;
      for (const t of cell.triangles) {
        const [a, b, c] = [index[t]!, index[t + 1]!, index[t + 2]!], n = Math.max(steps(span(a, b)), steps(span(b, c)), steps(span(c, a)));
        corners += ((n + 1) * (n + 2)) / 2;
      }
      return corners <= CELL_ROOM[level]!;
    };
    while (!plan() && edge < 40) edge *= 1.4;
    const first = this.space.take(corners);
    if (first < 0) return false;

    for (const t of cell.triangles) {
      const [a, b, c] = [index[t]!, index[t + 1]!, index[t + 2]!];
      const [ab, bc, ca] = [steps(span(a, b)), steps(span(b, c)), steps(span(c, a))], n = Math.max(ab, bc, ca);
      const row = (i: number) => used + i * (n + 1) - (i * (i - 1)) / 2;
      const start = first;
      for (let i = 0; i <= n; i++) {
        for (let j = 0; j <= n - i; j++) {
          // i steps towards c, j towards b
          let wb = j / n, wc = i / n;
          if (i === 0) wb = Math.round(wb * ab) / ab;
          else if (j === 0) wc = Math.round(wc * ca) / ca;
          else if (i + j === n) [wb, wc] = [1 - Math.round(wc * bc) / bc, Math.round(wc * bc) / bc];
          const wa = 1 - wb - wc, k = (start + row(i) + j) * STRIDE;
          const mix = (from: Float32Array, size: number, m: number) => from[a * size + m]! * wa + from[b * size + m]! * wb + from[c * size + m]! * wc;
          const x = mix(points, 3, 0), y = mix(points, 3, 1), z = mix(points, 3, 2);
          let nx = mix(normals, 3, 0), ny = mix(normals, 3, 1), nz = mix(normals, 3, 2);
          const l = 1 / Math.hypot(nx, ny, nz);
          nx *= l; ny *= l; nz *= l;
          out[k] = x; out[k + 1] = y; out[k + 2] = z;
          out[k + 3] = nx; out[k + 4] = ny; out[k + 5] = nz;
          out[k + 6] = mix(uv, 2, 0); out[k + 7] = mix(uv, 2, 1);
          for (let m = 0; m < 3; m++) out[k + 8 + m] = mix(colour, 3, m);
          out[k + 11] = turn[0]; out[k + 12] = turn[1]; out[k + 13] = turn[2];
          // Level ground belongs to the grass, and nothing may grow through a floor or a wall
          // The coarse rock is made of flat faces up to ten metres wide. Round them the way the normals at their corners say, but only outwards:
          // the coarse rock is still there underneath, and hollow edges make good cracks
          const bulge = mix(swell, 1, 0) + bulging(points, normals, a, b, c, wa, wb, wc, x, y, z, nx, ny, nz);
          const rise = closeRise(this.heights, x, y, z, nx, ny, nz, cell.rock.relief, prints, Math.min(Math.max(bulge * 0.8, 0), 1.6)) - SKIN;
          out[k + 14] = rise;
          out[k + 15] = out[k + 16] = out[k + 17] = 0;
        }
      }
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n - i; j++) {
          const p = start + row(i) + j, up = start + row(i + 1) + j;
          faces.push(p, p + 1, up);
          lean(out, p, p + 1, up);
          if (j < n - i - 1) {
            faces.push(p + 1, up + 1, up);
            lean(out, p + 1, up + 1, up);
          }
        }
      }
      // Pushed out by metres on one side and not on the other, a slope ends up looking quite another way than the coarse rock. The pictures are laid
      // by where it looks now, or they would run down it in streaks
      for (let i = 0, k = start * STRIDE; i < ((n + 1) * (n + 2)) / 2; i++, k += STRIDE) {
        const [x, y, z, nx, ny, nz] = [out[k + 15]!, out[k + 16]!, out[k + 17]!, out[k + 3]!, out[k + 4]!, out[k + 5]!], long = Math.hypot(x, y, z) || 1, way = x * nx + y * ny + z * nz < 0 ? -1 : 1;
        out[k + 15] = (x / long) * way + nx * 0.3; out[k + 16] = (y / long) * way + ny * 0.3; out[k + 17] = (z / long) * way + nz * 0.3;
      }
      used += ((n + 1) * (n + 2)) / 2;
    }
    cell.level = level;
    cell.start = first;
    cell.vertices = used;
    cell.faces = Uint32Array.from(faces);
    this.buffer.addUpdateRange(first * STRIDE, used * STRIDE);
    this.buffer.needsUpdate = true;
    return true;
  }
}

/** Hands out runs of a long buffer, and takes them back. */
export class Space {
  /** Free runs in order: where each starts, and how long it is. */
  private readonly free: [number, number][];

  constructor(size: number) {
    this.free = [[0, size]];
  }

  take(size: number): number {
    const i = this.free.findIndex((run) => run[1] >= size);
    if (i < 0) return -1;
    const run = this.free[i]!, start = run[0];
    run[0] += size;
    run[1] -= size;
    if (!run[1]) this.free.splice(i, 1);
    return start;
  }

  give(start: number, size: number): void {
    if (start < 0 || !size) return;
    let i = this.free.findIndex((run) => run[0] > start);
    if (i < 0) i = this.free.length;
    this.free.splice(i, 0, [start, size]);
    const after = this.free[i + 1], before = this.free[i - 1];
    if (after && start + size === after[0]) {
      this.free[i]![1] += after[1];
      this.free.splice(i + 1, 1);
    }
    if (before && before[0] + before[1] === start) {
      before[1] += this.free[i]![1];
      this.free.splice(i, 1);
    }
  }
}

/** Bring one copy of a rock into the world, and file its steep triangles under the cells they lie in. */
function cut(rock: Rock): void {
  const { source } = rock.formation, { matrix } = rock.instance;
  const position = source.getAttribute('position'), normal = source.getAttribute('normal'), map = source.getAttribute('uv'), tint = source.getAttribute('color'), index = source.getIndex()!;
  rock.relief = reliefOf(matrix);
  const count = position.count, turned = new THREE.Matrix3().getNormalMatrix(matrix);
  const whole: Shell = { swell: new Float32Array(count), points: new Float32Array(count * 3), normals: new Float32Array(count * 3), uv: new Float32Array(count * 2), colour: new Float32Array(count * 3), index: Uint32Array.from(index.array) };
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray(whole.points, i * 3);
    v.fromBufferAttribute(normal, i).applyMatrix3(turned).normalize().toArray(whole.normals, i * 3);
    whole.uv[i * 2] = map.getX(i); whole.uv[i * 2 + 1] = map.getY(i);
    whole.colour[i * 3] = tint.getX(i); whole.colour[i * 3 + 1] = tint.getY(i); whole.colour[i * 3 + 2] = tint.getZ(i);
  }
  const shell = shatter(whole);
  const bins = new Map<string, number[]>();
  for (let t = 0; t < shell.index.length; t += 3) {
    const [a, b, c] = [shell.index[t]!, shell.index[t + 1]!, shell.index[t + 2]!];
    if (Math.min(shell.normals[a * 3 + 1]!, shell.normals[b * 3 + 1]!, shell.normals[c * 3 + 1]!) > CLOSE_ROCK_BELOW) continue;
    const middle = (k: number) => Math.floor((shell.points[a * 3 + k]! + shell.points[b * 3 + k]! + shell.points[c * 3 + k]!) / 3 / CELL);
    if (middle(1) < -1) continue; // under the sea
    const key = `${middle(0)},${middle(1)},${middle(2)}`, bin = bins.get(key);
    if (bin) bin.push(t);
    else bins.set(key, [t]);
  }
  rock.shell = shell;
  const box = new THREE.Box3();
  rock.cells = [...bins.values()].map((triangles) => {
    box.makeEmpty();
    for (const t of triangles) for (let k = 0; k < 3; k++) box.expandByPoint(v.fromArray(shell.points, shell.index[t + k]! * 3));
    return { rock, centre: box.getCenter(new THREE.Vector3()), radius: box.getSize(v).length() / 2, triangles: Uint32Array.from(triangles), start: -1, level: -1, vertices: 0, faces: undefined, prints: undefined, seen: true, facing: facingOf(triangles, (i, out) => out.fromArray(shell.points, shell.index[i]! * 3)) };
  });
}

/** One list of triangles for all the cells of a formation that are in use. */
function join(formation: Formation): void {
  formation.changed = false;
  let total = 0;
  for (const cell of formation.cells) total += cell.seen ? cell.faces!.length : 0;
  if (total > formation.index.count) {
    formation.geometry.setIndex(formation.index = new THREE.BufferAttribute(new Uint32Array(Math.ceil(total * 1.6)), 1).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute);
  }
  let at = 0;
  for (const cell of formation.cells) {
    if (!cell.seen) continue;
    formation.index.set(cell.faces!, at);
    at += cell.faces!.length;
  }
  formation.index.clearUpdateRanges();
  formation.index.addUpdateRange(0, Math.max(at, 1));
  formation.index.needsUpdate = true;
  formation.geometry.setDrawRange(0, total);
}

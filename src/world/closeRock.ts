import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import type { Footprint } from './terrainMeadow';
import { ROCK, type Quality, type RockDetail } from '../core/settings';
import { FILM, THRIFT } from './thrift';
import { Gaze, turnedAway, type Facing } from './gaze';
import { hollowRound, type RockInstance, type RockLods } from './terrainRocks';
import { OFTEN } from '../rendering/hold';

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
/** How finely all this is done, by the player's setting. */
let detail: RockDetail = ROCK.balanced;
export function setCloseRock(quality: Quality): void {
  detail = ROCK[quality];
}
/** share: less than 1 lets coarser rock take over sooner, while people fill the picture. reach: metres to which rock is rebuilt at all. */
export const CLOSE = {
  share: 1, reach: uniform(ROCK.balanced.reach),
  /** Set once per picture. talk: people fill the picture. */
  attend(talk: boolean): void {
    this.share = talk ? 0.35 : 1;
    this.reach.value = talk ? 55 : detail.reach;
  },
};
/** Milliseconds that a picture may take after a cut, when nobody sees that it stalls: enough for a laptop to finish, and a limit for ultra. */
const CUT = 1600;
/** x y z, normal, uv, colour, turn, rise, lay. */
const STRIDE = 18;
/** Milliseconds of building right after a cut to another view of the same place. Where a picture takes long anyway, this share of it, or a wall would
 * stay coarse for a minute. The setting says how long it may take otherwise. */
const AT_A_CUT = 70, PART = 0.1, MOST_PATIENCE = 500;

/** Edges that stand out less than this need no skirt. */
const SKIRTED = 0.12;
interface Shell { points: Float32Array; normals: Float32Array; uv: Float32Array; colour: Float32Array; index: Uint32Array }
/** Coarse triangles with longer edges than this are cut into pieces, which are sorted into cells one by one: a cliff has triangles of thirty metres, and
 * detail should go where the camera is and not to a whole face. A piece is only a number: its triangle's, times MOST, and its own in there. */
export const PIECE = 6;
const FINEST = 4, MOST = 4 ** FINEST;
interface Cell { rock: Rock; centre: THREE.Vector3; radius: number; pieces: Uint32Array; /** Where its corners start in the buffer, or -1. */ start: number; level: number; vertices: number; faces: Uint32Array | undefined; prints: Near[] | undefined; seen: boolean; facing: Facing | undefined }
interface Rock { formation: Formation; instance: RockInstance; shell?: Shell; cells?: Cell[]; work?: Generator<undefined, void>; /** How far blocks may stand out: little on small rocks. */ relief: number }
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

/** Into how many steps an edge is cut, by its length alone, so that both faces that share it agree. */
const cuts = (length: number) => 2 ** Math.min(Math.max(Math.ceil(Math.log2(length / PIECE)), 0), FINEST);
/** For a triangle cut into 1, 2, 4... steps: the three corners of each piece, each as steps towards c and steps towards b. */
const PIECES = Array.from({ length: FINEST + 1 }, (_, power) => {
  const n = 2 ** power, out: number[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) {
    out.push(i, j, i, j + 1, i + 1, j);
    if (j < n - i - 1) out.push(i, j + 1, i + 1, j + 1, i + 1, j);
  }
  return Uint8Array.from(out);
});

/** A piece of a coarse triangle: which triangle, the shares that its corners a, b and c have in each corner of the piece, and where those are. */
interface Bit { t: number; share: Float64Array; at: Float64Array }
export const newBit = (): Bit => ({ t: 0, share: new Float64Array(9), at: new Float64Array(9) });
const bit = newBit();

const stepsAlong = (points: Float32Array, i: number, j: number) => cuts(Math.hypot(points[i * 3]! - points[j * 3]!, points[i * 3 + 1]! - points[j * 3 + 1]!, points[i * 3 + 2]! - points[j * 3 + 2]!));

/** How many pieces a triangle comes in. */
export function piecesOf({ points, index }: Pick<Shell, 'points' | 'index'>, t: number): number {
  const a = index[t]!, b = index[t + 1]!, c = index[t + 2]!;
  return Math.max(stepsAlong(points, a, b), stepsAlong(points, b, c), stepsAlong(points, c, a)) ** 2;
}

/** Look up a piece by its number. */
export function take({ points, index }: Pick<Shell, 'points' | 'index'>, piece: number, out: Bit): Bit {
  const t = Math.floor(piece / MOST) * 3, a = index[t]!, b = index[t + 1]!, c = index[t + 2]!;
  const ab = stepsAlong(points, a, b), bc = stepsAlong(points, b, c), ca = stepsAlong(points, c, a), n = Math.max(ab, bc, ca), list = PIECES[Math.log2(n)]!, first = (piece % MOST) * 6;
  out.t = t;
  for (let k = 0; k < 3; k++) {
    const i = list[first + k * 2]!, j = list[first + k * 2 + 1]!;
    let wb = j / n, wc = i / n;
    // As in build(): both sides of an edge cut it at the same places
    if (i === 0) wb = Math.round(wb * ab) / ab;
    else if (j === 0) wc = Math.round(wc * ca) / ca;
    else if (i + j === n) {
      wc = Math.round(wc * bc) / bc;
      wb = 1 - wc;
    }
    const wa = 1 - wb - wc;
    out.share[k * 3] = wa; out.share[k * 3 + 1] = wb; out.share[k * 3 + 2] = wc;
    for (let m = 0; m < 3; m++) out.at[k * 3 + m] = points[a * 3 + m]! * wa + points[b * 3 + m]! * wb + points[c * 3 + m]! * wc;
  }
  return out;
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
  private buffer!: THREE.InterleavedBuffer;
  private space!: Space;
  /** The setting that there is room for now. */
  private made?: RockDetail;
  private readonly shown = new Set<Cell>();
  private readonly at = new THREE.Vector3(Infinity, 0, 0);
  private busy = true;
  private job: { cell: Cell; level: number; work: ReturnType<CloseRock['build']> } | undefined;
  /** The part of its usual triangles that it was last built for. */
  private share = 1;
  private readonly gaze = new Gaze();
  private settled = false;
  private frames = 0;
  /** When it was last called. */
  private before = performance.now();

  constructor(lods: readonly RockLods[], private readonly heights: Uint8Array, private readonly prints: readonly Near[]) {
    super();
    for (const rock of lods) {
      const source = (rock.children[0] as THREE.InstancedMesh).geometry, geometry = new THREE.BufferGeometry();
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
    this.makeRoom();
  }

  /** Begin with an empty buffer, as large as the setting wants it. */
  private makeRoom(): void {
    this.made = detail;
    this.job = undefined;
    for (const cell of this.shown) cell.start = cell.level = -1;
    this.shown.clear();
    this.space = new Space(detail.room);
    this.buffer = new THREE.InterleavedBuffer(new Float32Array(detail.room * STRIDE), STRIDE).setUsage(OFTEN);
    for (const formation of this.formations) {
      formation.cells.clear();
      formation.changed = true;
      formation.geometry.dispose();
      let offset = 0;
      for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['turn', 3], ['rise', 1], ['lay', 3]] as const) {
        formation.geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, size, offset));
        offset += size;
      }
    }
    this.at.set(Infinity, 0, 0);
  }

  update(camera: THREE.Camera): void {
    if (this.made !== detail) this.makeRoom();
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
      const seen = this.gaze.sees(cell.centre, cell.radius + 1.6) && !turnedAway(cell.facing!, cell.centre, cell.radius + 1.6, this.gaze.eye, 0.35);
      if (seen === cell.seen) continue;
      cell.seen = seen;
      cell.rock.formation.changed = true;
    }
  }

  private gather(eye: THREE.Vector3): void {
    const moved = eye.distanceTo(this.at);
    const share = THRIFT.share * CLOSE.share;
    const { cut: jumped } = FILM, now = performance.now(), patience = THREE.MathUtils.clamp((now - this.before) * PART, detail.patience, MOST_PATIENCE);
    FILM.cut = false;
    this.before = now;
    if (moved < 1.5 && !this.busy && Math.abs(share - this.share) < 0.12) return;
    this.share = share;
    // After a cut to another place as much as possible is built at once, the nearest first. The rest follows as usual
    const until = now + (moved > 40 ? CUT : jumped ? Math.max(AT_A_CUT, patience) : patience);
    this.at.copy(eye);
    this.busy = false;
    if (this.job && this.goOn(until) === 'later') return;

    const near: { cell: Cell; far: number }[] = [];
    const hollow = hollowRound(eye, this.rocks.map((r) => r.instance));
    for (const rock of this.rocks) {
      if (hollow && rock.instance !== hollow) continue;
      if (rock.instance.centre.distanceTo(eye) > rock.instance.radius + CLOSE.reach.value) continue;
      if (!rock.cells) {
        if (performance.now() > until) {
          this.busy = true;
          continue;
        }
        // Spread over as many frames as it takes. Until then the coarse rock is all there is
        rock.work ??= cut(rock);
        let done = false;
        while (!done && performance.now() < until) done = !!rock.work.next().done;
        if (!done) {
          this.busy = true;
          continue;
        }
        delete rock.work;
      }
      for (const cell of rock.cells!) {
        const far = cell.centre.distanceTo(eye) - cell.radius;
        if (far < CLOSE.reach.value) near.push({ cell, far });
      }
    }
    near.sort((a, b) => a.far - b.far);
    const wanted = new Set(near.map((n) => n.cell));
    for (const cell of this.shown) if (!wanted.has(cell)) this.drop(cell);
    for (const { cell, far } of near) {
      // A little give, so that hovering at the border does not rebuild it over and over
      const inside = (k: 0 | 1 | 2) => far < detail.handOver[k] * this.share + (cell.level >= 0 && cell.level <= k ? (k ? 5 : 1.5) : 0);
      const level = inside(0) ? 0 : inside(1) ? 1 : inside(2) ? 2 : 3;
      if (cell.level === level) continue;
      if (performance.now() > until) {
        this.busy = true;
        break;
      }
      this.job = { cell, level, work: this.build(cell, level) };
      let built = this.goOn(until);
      // When it is full the furthest go without
      while (built === 'full' && near.at(-1)!.cell !== cell) {
        const last = near.pop()!.cell;
        if (last.level < 0) continue;
        this.drop(last);
        this.job = { cell, level, work: this.build(cell, level) };
        built = this.goOn(until);
      }
      if (built === 'full') break;
      if (built === 'later') return;
    }
  }

  /** Work on the cell that is being built until it is done or the time is up. */
  private goOn(until: number): 'done' | 'full' | 'later' {
    const { cell, work } = this.job!;
    for (;;) {
      const { done, value } = work.next();
      if (done) {
        this.job = undefined;
        if (!value) return 'full';
        // Only now does the old one go, so that there is never a hole
        if (cell.level >= 0) this.drop(cell);
        Object.assign(cell, value);
        this.shown.add(cell);
        cell.rock.formation.cells.add(cell);
        cell.rock.formation.changed = true;
        this.settled = false;
        return 'done';
      }
      if (performance.now() > until) {
        this.busy = true;
        return 'later';
      }
    }
  }

  /** Corners at the same place agree on how the surface looks there, or moss and stone would change along every line where two faces meet. */
  private *weld(first: number, count: number): Generator<undefined, void> {
    const out = this.buffer.array as Float32Array, heads = new Map<number, number>(), next = new Int32Array(count).fill(-1);
    for (let i = 0; i < count; i++) {
      if (i % 600 === 599) yield;
      const k = (first + i) * STRIDE, key = Math.round(out[k]! * 50) * 73856093 + Math.round(out[k + 1]! * 50) * 19349663 + Math.round(out[k + 2]! * 50) * 83492791;
      next[i] = heads.get(key) ?? -1;
      heads.set(key, i);
    }
    let since = 0;
    for (const head of heads.values()) {
      if (next[head] === -1) continue;
      if (++since % 300 === 299) yield;
      const h = (first + head) * STRIDE + 15, ax = out[h]!, ay = out[h + 1]!, az = out[h + 2]!;
      let [x, y, z] = [0, 0, 0];
      // Not across a real edge
      const alike = (k: number) => out[k]! * ax + out[k + 1]! * ay + out[k + 2]! * az > 0.35;
      for (let i = head; i !== -1; i = next[i]!) { const k = (first + i) * STRIDE + 15; if (alike(k)) { x += out[k]!; y += out[k + 1]!; z += out[k + 2]!; } }
      const l = 1 / (Math.hypot(x, y, z) || 1);
      for (let i = next[head]!; i !== -1; i = next[i]!) { const k = (first + i) * STRIDE + 15; if (alike(k)) { out[k] = x * l; out[k + 1] = y * l; out[k + 2] = z * l; } }
      out[h] = x * l; out[h + 1] = y * l; out[h + 2] = z * l;
    }
  }

  private drop(cell: Cell): void {
    this.space.give(cell.start, cell.vertices);
    this.shown.delete(cell);
    cell.start = cell.level = -1;
    cell.rock.formation.cells.delete(cell);
    cell.rock.formation.changed = true;
  }

  /** Cut each triangle of a cell into smaller ones, and work out how far every corner stands out. Pauses often. Gives nothing when there is no room left. */
  private *build(cell: Cell, level: number): Generator<undefined, Pick<Cell, 'level' | 'start' | 'vertices' | 'faces'> | undefined> {
    const { points, normals, uv, colour, index } = cell.rock.shell!, { turn } = cell.rock.instance;
    const out = this.buffer.array as Float32Array;
    cell.prints ??= this.prints.filter((p) => p.centre.distanceTo(cell.centre) < p.radius + cell.radius + 3);
    const prints = cell.prints.map((p) => p.print);
    let used = 0, corners = 0, triangles = 0, filled = 0;
    // The lengths of each piece's edges, for a plan that may take several tries, and the ways that they look
    const { pieces } = cell, sides = new Float32Array(pieces.length * 3), ways = new Float32Array(cell.facing ? 0 : pieces.length * 3), axis = new THREE.Vector3();
    for (let i = 0; i < pieces.length; i++) {
      if (i % 150 === 149) yield;
      const { at } = take(cell.rock.shell!, pieces[i]!, bit);
      for (let k = 0; k < 3; k++) {
        const o = k * 3, q = ((k + 1) % 3) * 3;
        sides[i * 3 + k] = Math.hypot(at[o]! - at[q]!, at[o + 1]! - at[q + 1]!, at[o + 2]! - at[q + 2]!);
      }
      if (cell.facing) continue;
      v.fromArray(at);
      flat.fromArray(at, 3).sub(v).cross(side.fromArray(at, 6).sub(v)).normalize().toArray(ways, i * 3);
      axis.add(flat);
    }
    // Edges that no other piece of this cell shares. The cell beyond may be cut more or less finely, and then the two do not quite meet
    const corner = new Map<number, number>(), lone = new Map<number, number>(), name = (k: number) => {
      const key = Math.round(bit.at[k]! * 100) * 73856093 + Math.round(bit.at[k + 1]! * 100) * 19349663 + Math.round(bit.at[k + 2]! * 100) * 83492791;
      let id = corner.get(key);
      if (id === undefined) corner.set(key, id = corner.size);
      return id;
    };
    for (let i = 0; i < pieces.length; i++) {
      if (i % 150 === 149) yield;
      take(cell.rock.shell!, pieces[i]!, bit);
      const ids = [name(0), name(3), name(6)] as const;
      for (let k = 0; k < 3; k++) {
        const [p, q] = [ids[k]!, ids[(k + 1) % 3]!];
        if (p === q) continue;
        const key = Math.min(p, q) * 1e6 + Math.max(p, q);
        if (lone.has(key)) lone.set(key, -1);
        else lone.set(key, i * 3 + k);
      }
    }
    const border = new Uint8Array(pieces.length * 3);
    for (const side of lone.values()) if (side >= 0) border[side] = 1;
    if (!cell.facing) {
      let least = axis.lengthSq() < 1e-6 ? 0 : 1;
      axis.normalize();
      for (let i = 0; i < ways.length; i += 3) if (ways[i] || ways[i + 1] || ways[i + 2]) least = Math.min(least, ways[i]! * axis.x + ways[i + 1]! * axis.y + ways[i + 2]! * axis.z);
      cell.facing = { axis, stray: least <= 0 ? 1 : Math.sqrt(1 - least * least) };
    }
    // Edges are cut into halves, quarters and so on by their length alone, so neighbours always agree along the one they share
    let edge: number = detail.edges[level]!;
    const steps = (length: number) => 2 ** Math.min(Math.max(Math.ceil(Math.log2(length / edge)), 0), 5);
    const plan = () => {
      corners = triangles = 0;
      for (let i = 0; i < sides.length; i += 3) {
        const n = steps(Math.max(sides[i]!, sides[i + 1]!, sides[i + 2]!));
        corners += ((n + 1) * (n + 2)) / 2;
        triangles += n * n;
        const edges = border[i]! + border[i + 1]! + border[i + 2]!;
        corners += edges * (n + 1);
        triangles += edges * 2 * n;
      }
      return corners <= detail.cell[level]!;
    };
    while (!plan() && edge < 40) edge *= 1.4;
    const first = this.space.take(corners);
    if (first < 0) return undefined;
    yield;
    const faces = new Uint32Array(triangles * 3);
    let since = 0;

    for (let piece = 0; piece < cell.pieces.length; piece++) {
      if (used - since > 250) {
        since = used;
        yield;
      }
      take(cell.rock.shell!, cell.pieces[piece]!, bit);
      const { t, share: own } = bit, a = index[t]!, b = index[t + 1]!, c = index[t + 2]!;
      const ab = steps(sides[piece * 3]!), bc = steps(sides[piece * 3 + 1]!), ca = steps(sides[piece * 3 + 2]!), n = Math.max(ab, bc, ca);
      // Where the smooth normal of a corner points along the face or even into it, as at a knife-sharp fold, the fine surface would sink behind the coarse
      // one, which then shows as a pale smooth shard. There it goes the way of the face instead
      side.fromArray(points, c * 3).sub(v.fromArray(points, a * 3));
      flat.fromArray(points, b * 3).sub(v).cross(side).normalize();
      const [fx, fy, fz] = [flat.x, flat.y, flat.z];
      const row = (i: number) => used + i * (n + 1) - (i * (i - 1)) / 2;
      const start = first;
      for (let i = 0; i <= n; i++) {
        for (let j = 0; j <= n - i; j++) {
          // i steps towards c, j towards b
          let wb = j / n, wc = i / n;
          if (i === 0) wb = Math.round(wb * ab) / ab;
          else if (j === 0) wc = Math.round(wc * ca) / ca;
          else if (i + j === n) [wb, wc] = [1 - Math.round(wc * bc) / bc, Math.round(wc * bc) / bc];
          const pa = 1 - wb - wc, k = (start + row(i) + j) * STRIDE;
          // From shares of the piece to shares of the whole triangle
          const wa = pa * own[0]! + wb * own[3]! + wc * own[6]!;
          [wb, wc] = [pa * own[1]! + wb * own[4]! + wc * own[7]!, pa * own[2]! + wb * own[5]! + wc * own[8]!];
          const mix = (from: Float32Array, size: number, m: number) => from[a * size + m]! * wa + from[b * size + m]! * wb + from[c * size + m]! * wc;
          const x = mix(points, 3, 0), y = mix(points, 3, 1), z = mix(points, 3, 2);
          let nx = mix(normals, 3, 0), ny = mix(normals, 3, 1), nz = mix(normals, 3, 2);
          const l = 1 / Math.hypot(nx, ny, nz);
          nx *= l; ny *= l; nz *= l;
          const agree = nx * fx + ny * fy + nz * fz;
          if (agree < 0.4) {
            const more = 0.4 - agree;
            nx += fx * more; ny += fy * more; nz += fz * more;
            const m = 1 / Math.hypot(nx, ny, nz);
            nx *= m; ny *= m; nz *= m;
          }
          out[k] = x; out[k + 1] = y; out[k + 2] = z;
          out[k + 3] = nx; out[k + 4] = ny; out[k + 5] = nz;
          out[k + 6] = mix(uv, 2, 0); out[k + 7] = mix(uv, 2, 1);
          for (let m = 0; m < 3; m++) out[k + 8 + m] = mix(colour, 3, m);
          out[k + 11] = turn[0]; out[k + 12] = turn[1]; out[k + 13] = turn[2];
          // Level ground belongs to the grass, and nothing may grow through a floor or a wall
          // The coarse rock is made of flat faces up to ten metres wide. Round them the way the normals at their corners say, but only outwards:
          // the coarse rock is still there underneath, and hollow edges make good cracks
          const bulge = bulging(points, normals, a, b, c, wa, wb, wc, x, y, z, nx, ny, nz);
          const rise = closeRise(this.heights, x, y, z, nx, ny, nz, cell.rock.relief, prints, Math.min(Math.max(bulge * 0.8, 0), 1.6)) - SKIN;
          // Where it ends, at level ground, it dives into the coarse rock. It would hover a hand's breadth above it, and at a rim one could look under it into the sky
          out[k + 14] = rise - 0.14 * smooth(CLOSE_ROCK_BELOW - 0.06, CLOSE_ROCK_BELOW, ny);
          out[k + 15] = out[k + 16] = out[k + 17] = 0;
        }
      }
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n - i; j++) {
          const p = start + row(i) + j, up = start + row(i + 1) + j;
          faces[filled++] = p; faces[filled++] = p + 1; faces[filled++] = up;
          lean(out, p, p + 1, up);
          if (j < n - i - 1) {
            faces[filled++] = p + 1; faces[filled++] = up + 1; faces[filled++] = up;
            lean(out, p + 1, up + 1, up);
          }
        }
      }
      // Pushed out by metres on one side and not on the other, a slope ends up looking quite another way than the coarse rock. The pictures are laid
      // by where it looks now, or they would run down it in streaks
      for (let i = 0, k = (start + used) * STRIDE; i < ((n + 1) * (n + 2)) / 2; i++, k += STRIDE) {
        const [x, y, z, nx, ny, nz] = [out[k + 15]!, out[k + 16]!, out[k + 17]!, out[k + 3]!, out[k + 4]!, out[k + 5]!], long = Math.hypot(x, y, z) || 1, mine = long === 1 && !x && !y && !z ? 1 : 0.3, way = x * nx + y * ny + z * nz < 0 ? -1 : 1;
        out[k + 15] = (x / long) * way + nx * mine; out[k + 16] = (y / long) * way + ny * mine; out[k + 17] = (z / long) * way + nz * mine;
      }
      const top = used;
      used += ((n + 1) * (n + 2)) / 2;
      // A skirt from such an edge down into the coarse rock, or the sky would shine through the slit
      for (let k = 0; k < 3; k++) {
        if (!border[piece * 3 + k]) continue;
        const on = (m: number) => (k === 0 ? m : k === 1 ? m * (n + 1) - (m * (m - 1)) / 2 + n - m : (n - m) * (n + 1) - ((n - m) * (n - m - 1)) / 2);
        let high = 0;
        for (let m = 0; m <= n; m++) high = Math.max(high, out[(start + top + on(m)) * STRIDE + 14]!);
        if (high < SKIRTED) continue;
        const low = start + used;
        for (let m = 0; m <= n; m++) {
          const from = (start + top + on(m)) * STRIDE, to = (low + m) * STRIDE;
          out.copyWithin(to, from, from + STRIDE);
          out[to + 14] = -0.1;
        }
        for (let m = 0; m < n; m++) {
          const p = start + top + on(m), q = start + top + on(m + 1);
          faces[filled++] = p; faces[filled++] = low + m; faces[filled++] = q;
          faces[filled++] = q; faces[filled++] = low + m; faces[filled++] = low + m + 1;
        }
        used += n + 1;
      }
    }
    yield;
    yield* this.weld(first, used);
    this.buffer.addUpdateRange(first * STRIDE, used * STRIDE);
    this.buffer.needsUpdate = true;
    return { level, start: first, vertices: corners, faces: faces.subarray(0, filled) };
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

/** Bring one copy of a rock into the world, and file the pieces of its steep triangles under the cells they lie in. Pauses often, so that it can be spread over many frames. */
function* cut(rock: Rock): Generator<undefined, void> {
  const { source } = rock.formation, { matrix } = rock.instance;
  const position = source.getAttribute('position'), normal = source.getAttribute('normal'), map = source.getAttribute('uv'), tint = source.getAttribute('color'), index = source.getIndex()!;
  rock.relief = reliefOf(matrix);
  const count = position.count, turned = new THREE.Matrix3().getNormalMatrix(matrix), p = new THREE.Vector3();
  const shell: Shell = { points: new Float32Array(count * 3), normals: new Float32Array(count * 3), uv: new Float32Array(count * 2), colour: new Float32Array(count * 3), index: Uint32Array.from(index.array) };
  for (let i = 0; i < count; i++) {
    p.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray(shell.points, i * 3);
    p.fromBufferAttribute(normal, i).applyMatrix3(turned).normalize().toArray(shell.normals, i * 3);
    shell.uv[i * 2] = map.getX(i); shell.uv[i * 2 + 1] = map.getY(i);
    shell.colour[i * 3] = tint.getX(i); shell.colour[i * 3 + 1] = tint.getY(i); shell.colour[i * 3 + 2] = tint.getZ(i);
    if (i % 250 === 249) yield;
  }
  const bins = new Map<number, { pieces: number[]; box: THREE.Box3 }>(), part = newBit();
  let since = 0;
  for (let t = 0; t < shell.index.length; t += 3) {
    const [a, b, c] = [shell.index[t]!, shell.index[t + 1]!, shell.index[t + 2]!];
    if (Math.min(shell.normals[a * 3 + 1]!, shell.normals[b * 3 + 1]!, shell.normals[c * 3 + 1]!) > CLOSE_ROCK_BELOW) continue;
    for (let k = 0, n = piecesOf(shell, t); k < n; k++) {
      const piece = (t / 3) * MOST + k, { at } = take(shell, piece, part);
      if (++since % 100 === 0) yield;
      const middle = (m: number) => Math.floor((at[m]! + at[m + 3]! + at[m + 6]!) / 3 / CELL);
      if (middle(1) < -1) continue; // under the sea
      const key = ((middle(0) + 4096) * 8192 + middle(1) + 4096) * 8192 + middle(2) + 4096;
      let bin = bins.get(key);
      if (!bin) bins.set(key, bin = { pieces: [], box: new THREE.Box3() });
      bin.pieces.push(piece);
      for (let m = 0; m < 9; m += 3) bin.box.expandByPoint(p.fromArray(at, m));
    }
  }
  const cells: Cell[] = [];
  for (const { pieces, box } of bins.values()) {
    cells.push({ rock, centre: box.getCenter(new THREE.Vector3()), radius: box.getSize(p).length() / 2, pieces: Uint32Array.from(pieces), start: -1, level: -1, vertices: 0, faces: undefined, prints: undefined, seen: true, facing: undefined });
    if (cells.length % 100 === 0) yield;
  }
  rock.shell = shell;
  rock.cells = cells;
}

/** One list of triangles for all the cells of a formation that are in use. */
function join(formation: Formation): void {
  formation.changed = false;
  let total = 0;
  for (const cell of formation.cells) total += cell.seen ? cell.faces!.length : 0;
  if (total > formation.index.count) {
    formation.index.dispose();
    formation.geometry.setIndex(formation.index = new THREE.BufferAttribute(new Uint32Array(Math.ceil(total * 1.6)), 1).setUsage(OFTEN) as THREE.BufferAttribute);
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

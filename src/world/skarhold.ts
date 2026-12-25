import * as THREE from 'three/webgpu';
import { attribute } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HERO_LAYER } from '../rendering/atmosphere';
import { Buildings, CASTER, flags, loadKit, mergePieces, placed, SHARP, Surveyor, windTime, type Placed } from './architecture';
import { SmokeColumns } from '../effects';
import { GROUPS, composeGroups, composeQuay, Cranes, netMaterial, swaying } from './dressing';
import { Folk, type Post, type Round } from './folk';
import { Goats } from './goats';
import { Gulls } from './gulls';
import { LAMPS } from './lamps';
import type { WorldPart } from './index';
import { rng } from './noise';
import { ZONES } from './zones';

const [bx, bz] = ZONES.skarhold.centre;
/** Where shot 06 looks from. The village faces this way. */
const VIEW: [number, number] = [bx + 940, bz + 1120];
const DECK = 12;

/** [piece or group from dressing.ts, share of the deck's length from the stair end (0) to the far end (1), metres in front of the wall, degrees]. */
type Spot = [piece: string, share: number, out: number, degrees: number];

/** What a terrace carries. bays counts deck modules of 12 m. */
const PLANS: Record<string, { bays: number; on: Spot[] }> = {
  fishers: { bays: 5, on: [['hut', 0.24, 0, 8], ['rack', 0.44, 5.5, 4], ['stores', 0.35, 6.6, 0], ['hut', 0.62, 0, -10], ['crane', 0.86, 3, 0]] },
  homes: { bays: 6, on: [['longhouse', 0.2, -3, 6], ['stores', 0.32, 6.6, 10], ['washday', 0.4, 7, 0], ['longhouse', 0.46, -4, -5], ['hearth', 0.57, 2, 0], ['shed', 0.66, 1, 0], ['mending', 0.75, 5.5, 0], ['hut', 0.85, 0, -8]] },
  hall: { bays: 7, on: [['hall', 0.33, -6, 4], ['barrels', 0.45, 6, 0], ['stores', 0.52, 6, 0], ['longhouse', 0.68, -3, -7], ['washday', 0.79, 7, 0], ['hut', 0.88, 0, 6]] },
  yard: { bays: 5, on: [['longhouse', 0.24, -3, 5], ['hearth', 0.37, 3, 0], ['rack', 0.46, 5.5, 0], ['shed', 0.5, 0, -6], ['mending', 0.62, 6, 0], ['longhouse', 0.76, -3, -6], ['barrels', 0.91, 5, 0]] },
  watch: { bays: 4, on: [['hut', 0.26, 0, 6], ['barrels', 0.41, 3, 0], ['stores', 0.48, 6, 0], ['watchtower', 0.76, 3, 0]] },
  dock: { bays: 4, on: [['shed', 0.24, 1, 6], ['stores', 0.42, 6.4, 0], ['shed', 0.54, 1, -8], ['landing', 0.62, 6.2, 0], ['crane', 0.82, 3, 0]] },
  cots: { bays: 4, on: [['hut', 0.22, 0, 9], ['washday', 0.37, 6.8, 0], ['shed', 0.5, 1, 0], ['hearth', 0.64, 1.5, 0], ['hut', 0.8, 0, -9], ['barrels', 0.94, 5, 0]] },
};

interface Spire {
  axis: [number, number];
  /** Wall distance to assume where the survey finds nothing. */
  radius: number;
  /** Degrees that the middle of its village is turned away from the view, clockwise from above. */
  turn: number;
  /** Lowest deck, and stair flights (9 m up, 12 m along) between one deck and the next. */
  base: number;
  flights: number;
  /** Plans from the bottom up. They stand left and right of the stairs in turn, as in the plate. */
  decks: string[];
  /** Decks that have a cliff lift at the far end. */
  lifts: number[];
}
const SPIRES: Record<string, Spire> = {
  great: { axis: [bx - 180, bz - 40], radius: 240, turn: 11, base: 282, flights: 5, decks: ['fishers', 'homes', 'hall', 'yard', 'homes', 'dock', 'yard', 'cots', 'homes', 'watch'], lifts: [0, 3, 6] },
  east: { axis: [bx + 190, bz - 330], radius: 167, turn: 8, base: 327, flights: 5, decks: ['yard', 'homes', 'watch', 'yard', 'cots', 'watch'], lifts: [3] },
  outer: { axis: [bx + 420, bz + 60], radius: 92, turn: 0, base: 262, flights: 4, decks: ['cots', 'dock', 'yard', 'watch'], lifts: [1] },
  south: { axis: [bx - 330, bz + 430], radius: 185, turn: 22, base: 290, flights: 5, decks: ['fishers', 'yard', 'homes', 'cots', 'watch'], lifts: [2] },
};

/** Rope bridges between decks: [spire, deck number] at each end. */
const BRIDGES: { from: [string, number]; to: [string, number]; sag: number }[] = [
  { from: ['great', 1], to: ['east', 0], sag: 9 }, { from: ['great', 7], to: ['east', 5], sag: 9 }, { from: ['outer', 3], to: ['east', 1], sag: 16 },
  { from: ['south', 1], to: ['great', 2], sag: 9 }, { from: ['south', 4], to: ['great', 4], sag: 9 },
];

/** Where the smoke leaves each building, from its own origin. */
const CHIMNEYS: Record<string, THREE.Vector3> = {
  hall: new THREE.Vector3(1.84, 15.6, -4.5), longhouse: new THREE.Vector3(1.38, 11.2, -3.4), hut: new THREE.Vector3(1.02, 8.9, -1.7),
};

/** The deck where the game begins has a plan of its own, in metres from where the player starts: to the left, and out towards the sea, and degrees.
 * The scenes of src/story play between 5 to the right and 4 to the left, up to 9 out: nothing solid may stand there. */
export const QUAY: readonly (readonly [piece: string, left: number, out: number, degrees: number])[] = [
  ['stores', 3.2, -2.7, 0], ['boatyard', -10.6, 3.4, 90], ['landing', 8.8, 3.3, 10], ['mending', 15.6, 1, 173], ['net_heap', 14.3, 0.2, 23], ['net_frame', 17.5, -3.2, -3], ['washday', 22.5, -3.6, 0],
  ['lantern', 5.1, 1.5, -40], ['lantern', -8.2, -1.3, 60], ['barrels', 12.9, 2.2, -37], ['hearth', 13.2, -2, 103], ['coil', 1.7, 6.8, 43], ['oars', -0.6, -3.1, 0], ['floats', 4.95, 6.35, 1], ['net_heap', -7.6, -0.6, 83], ['lantern', -1.6, 8, -80],
];
const QUAY_AT = new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(17)).setPosition(-1601, 283.4, 518.6);
const FROM_QUAY = QUAY_AT.clone().invert();
/** Where that deck's rail is open, x and z. */
export const GAP = [-1601.7, 528.4] as const;
/** Middles of its four corners: the store by the rock, the landing table, the boat, and beyond the hut. */
const CORNERS = [[1, -3], [7, 4.5], [-10, 2.5], [17, -1]] as const;
const QUAY_TURN = THREE.MathUtils.degToRad(17);

/** What comes from the close-up kits and takes no part in the plain one. */
const DRESSING = new Set(['laundry', 'coil', 'oars', 'floats', 'bench', 'stores', 'barrels', 'landing', 'mending', 'boatyard', 'washday', 'hearth']);

/** A deck once the wall behind it has been found. Distances along it run clockwise from the middle of the stairs. */
class Ledge {
  readonly y: number;
  readonly side: number;
  readonly bays: number;
  readonly wall: number;
  readonly items: Placed[] = [];
  readonly on: Spot[];
  /** Where the stairs arrive, and the far end. */
  readonly near: number;
  readonly far: number;
  private readonly facing: number;
  private readonly walls: number[];

  constructor(readonly spire: Spire, readonly index: number, survey: Surveyor) {
    const { axis, radius, base, flights, decks, turn } = spire;
    ({ bays: this.bays, on: this.on } = PLANS[decks[index]!]!);
    this.y = base + index * flights * 9;
    this.side = index % 2 ? 1 : -1;
    this.near = this.side * flights * 6;
    this.far = this.near + this.side * this.bays * DECK;
    this.facing = Math.atan2(VIEW[0] - axis[0], VIEW[1] - axis[1]) - THREE.MathUtils.degToRad(turn);
    const reads = [0, 0.25, 0.5, 0.75, 1].map((k) => survey.wall(axis, this.y - 3, this.facing + (this.near + (this.far - this.near) * k) / radius, radius));
    // Lean towards the bulges, which would swallow a house, but do not follow a single spike or cleft too far.
    this.wall = [...reads].sort((a, b) => a - b)[3]!;
    this.walls = reads.map((w, i) => THREE.MathUtils.clamp(((reads[i - 1] ?? w) + w * 2 + (reads[i + 1] ?? w)) / 4, this.wall - 5, this.wall + 5));
  }

  /** The smoothed wall behind a point along the deck. */
  private wallAt(along: number): number {
    const t = THREE.MathUtils.clamp((along - this.near) / (this.far - this.near), 0, 1) * 4;
    const i = Math.min(3, Math.floor(t));
    return THREE.MathUtils.lerp(this.walls[i]!, this.walls[i + 1]!, t - i);
  }

  /** Long decks step up once, half way along, so that they do not read as one slab. */
  level(along: number): number {
    return this.bays > 4 && (along - this.near) * this.side > this.step * DECK ? 1.4 : 0;
  }

  /** The bay after which the deck steps up. */
  get step(): number {
    return Math.floor(this.bays / 2);
  }

  /** The wall where the stairs arrive. */
  get landing(): number {
    return this.walls[0]!;
  }

  /** The azimuth at a distance along the deck. */
  angle(along: number): number {
    return this.facing + along / (this.wall + 4);
  }

  /** A point along the deck, out metres in front of the wall. */
  point(along: number, out: number, up = 0): THREE.Vector3 {
    const a = this.angle(along), r = this.wallAt(along) + out;
    const { axis } = this.spire;
    return new THREE.Vector3(axis[0] + Math.sin(a) * r, this.y + up + this.level(along), axis[1] + Math.cos(a) * r);
  }

  put(piece: string, along: number, out: number, degrees = 0, up = 0, scale: number | [number, number, number] = 1): void {
    this.items.push(placed(piece, this.point(along, out, up), this.angle(along) + THREE.MathUtils.degToRad(degrees), scale));
  }
}

function* layOut(survey: Surveyor): Generator<unknown, { items: Placed[]; cloth: Placed[]; washing: Placed[]; nets: Placed[]; heaps: Placed[]; quay: Placed[]; ledges: Ledge[] }, void> {
  const random = rng(31);
  const cloth: Placed[] = [], washing: Placed[] = [], nets: Placed[] = [], heaps: Placed[] = [], quay: Placed[] = [];
  const spires = new Map<string, Ledge[]>();
  for (const [name, spire] of Object.entries(SPIRES)) {
    const decks: Ledge[] = [];
    for (let i = 0; i < spire.decks.length; i++) {
      decks.push(new Ledge(spire, i, survey));
      yield;
    }
    spires.set(name, decks);
  }
  const ledges = [...spires.values()].flat();
  const gaps = new Map<Ledge, number[]>(ledges.map((l) => [l, []]));
  const wind = Math.atan2(-0.9, 0.45);

  const flagAt = (ledge: Ledge, along: number, out: number, up = 0) => {
    ledge.put('flagpole', along, out, 0, up);
    cloth.push(placed('flag', ledge.point(along, out, up + 8.6), wind + random() * 0.5));
  };

  for (const ledge of ledges) {
    const { bays, near, far, side } = ledge;
    const along = (share: number) => near + (far - near) * share;
    for (let i = 0; i < bays; i++) ledge.put('deck', along((i + 0.5) / bays), 3, 0, random() * 0.12 - 0.06);
    if (ledge.level(far)) {
      const at = near + side * ledge.step * DECK;
      ledge.put('stair', at - side * 2.4, 6.4, 0, 0, [side * 0.2, 0.155, 1]);
    }
    for (const [piece, share, out, turn] of ledge.on) {
      ledge.put(piece, along(share), out, turn * side);
      if (piece === 'washday') washing.push(placed('washing', ledge.point(along(share), out, 2.2), ledge.angle(along(share)) + THREE.MathUtils.degToRad(turn * side)));
      if (piece === 'crane') gaps.get(ledge)!.push(along(share));
    }
    for (let share = 0.12; share < 1; share += 22 / (bays * DECK)) ledge.put('lantern', along(share), 8.3);
    flagAt(ledge, along(0.985), 8.2);
    if (ledge.spire.lifts.includes(ledge.index)) ledge.put('lift', far + side * 2.6, 3.4);
  }

  // Stairs climb across the middle from each deck to the next one on the other side.
  for (const decks of spires.values()) {
    for (let i = 0; i + 1 < decks.length; i++) {
      const a = decks[i]!, b = decks[i + 1]!, { flights } = a.spire;
      // Corners of the stairs, shifting from one deck's wall to the other's, so that the flights always join.
      const corner = (k: number) => a.point(a.near - a.side * 12 * k, 2.6 + (b.landing - a.landing) * (k / flights), k * 9 + b.level(b.near) * (k / flights));
      for (let k = 0; k < flights; k++) {
        const p = corner(k), run = corner(k + 1).sub(p), length = Math.hypot(run.x, run.z);
        // The model climbs along +X with the cliff behind it. Mirrored, it climbs the other way.
        const turn = Math.atan2(-run.z, run.x) + (a.side > 0 ? Math.PI : 0);
        a.items.push(placed('stair', p, turn, [(-a.side * length) / 12, run.y / 9, 1]));
        if (k) a.items.push(placed('deck', p.clone().setY(p.y - 0.05), turn, [0.24, 1, 0.5]));
      }
    }
  }

  for (const { from, to, sag } of BRIDGES) {
    const a = spires.get(from[0])![from[1]]!, b = spires.get(to[0])![to[1]]!;
    // Leave from the ends that are nearest to each other.
    const ends = [a.near, a.far].flatMap((ea) => [b.near, b.far].map((eb) => ({ ea, eb, d: a.point(ea, 5).distanceTo(b.point(eb, 5)) })));
    const { ea, eb } = ends.sort((m, n) => m.d - n.d)[0]!;
    const inward = (ledge: Ledge, end: number) => end + Math.sign((ledge.near + ledge.far) / 2 - end) * 2.5;
    const p = a.point(inward(a, ea), 6.5, 0.05), q = b.point(inward(b, eb), 6.5, 0.05);
    const toward = Math.atan2(-(q.z - p.z), q.x - p.x);
    a.items.push(placed('bridge_post', p, toward + Math.PI));
    b.items.push(placed('bridge_post', q, toward));
    gaps.get(a)!.push(inward(a, ea), ea);
    gaps.get(b)!.push(inward(b, eb), eb);
    const n = Math.round(p.distanceTo(q) / 4);
    const at = (t: number) => p.clone().lerp(q, t).setY(THREE.MathUtils.lerp(p.y, q.y, t) - sag * 4 * t * (1 - t));
    for (let i = 0; i < n; i++) {
      const s = at(i / n), e = at((i + 1) / n);
      const x = e.clone().sub(s), z = new THREE.Vector3(x.x, 0, x.z).normalize().cross(new THREE.Vector3(0, 1, 0));
      const y = z.clone().cross(x).normalize();
      a.items.push({ piece: 'bridge', matrix: new THREE.Matrix4().makeBasis(x.divideScalar(4), y, z).setPosition(s.add(e).multiplyScalar(0.5)) });
    }
  }

  // Railings along every open edge, with gaps for bridges and cranes.
  for (const ledge of ledges) {
    const open = (at: number, width: number) => gaps.get(ledge)!.some((g) => Math.abs(g - at) < width);
    const [low, high] = [Math.min(ledge.near, ledge.far), Math.max(ledge.near, ledge.far)];
    for (let along = low + 2.1; along < high; along += 4.05) if (!open(along, 3)) ledge.put('rail', along, 9.1);
    if (!open(ledge.far, 1)) for (const out of [7, 3]) ledge.put('rail', ledge.far - ledge.side * 0.15, out, 90);
    if (!open(ledge.near, 1)) ledge.put('rail', ledge.near + ledge.side * 0.15, 7.2, 90);
  }
  for (const [piece, left, out, degrees] of QUAY) {
    const at = (up: number): Placed => placed(piece, new THREE.Vector3(left, up, out).applyMatrix4(QUAY_AT), QUAY_TURN + THREE.MathUtils.degToRad(degrees));
    if (piece === 'net_frame') {
      nets.push({ ...at(2.26), piece: 'net_hung' });
      quay.push({ ...at(0), piece: 'laundry' });
    } else if (piece === 'floats') quay.push(at(0.98));
    else if (piece === 'lantern') ledges[0]!.items.push(at(0));
    else if (piece === 'net_heap') heaps.push(at(0.01));
    else quay.push(at(0));
    if (piece === 'washday') washing.push({ ...at(2.2), piece: 'washing' });
  }
  // The gap in the rail, where gliders leave, is a gate: a lantern on either side, each with a streamer that shows the wind
  for (const { piece, matrix } of ledges[0]!.items) {
    const at = new THREE.Vector3().setFromMatrixPosition(matrix);
    if (piece === 'lantern' && Math.hypot(at.x - GAP[0], at.z - GAP[1]) < 2.8) cloth.push(placed('flag', at.setY(at.y + 2.9), wind + random() * 0.3, 0.34));
  }
  return { items: ledges.flatMap((l) => l.items), cloth, washing, nets, heaps, quay, ledges };
}

/** Work that belongs to a group of things: where people stand or sit by it, in its own metres, and what they do. */
const WORK: Record<string, readonly { x: number; z: number; up?: number; degrees: number; clip: string; holds?: 'mallet' }[]> = {
  landing: [{ x: -0.35, z: -0.68, degrees: 0, clip: 'gut' }, { x: 0.75, z: -0.72, degrees: -6, clip: 'gut' }],
  mending: [{ x: -0.4, z: -0.58, degrees: 5, clip: 'mend' }, { x: 0.42, z: -0.58, degrees: -12, clip: 'sit_talk' }],
  boatyard: [{ x: -0.35, z: 1.1, degrees: 180, clip: 'hammer', holds: 'mallet' }],
  washday: [{ x: 1.2, z: 1.42, degrees: 180, clip: 'gut' }],
  hearth: [{ x: 0.9, z: 1.2, degrees: 200, clip: 'talk' }, { x: 0.1, z: 1.5, degrees: 110, clip: 'listen' }],
  stores: [{ x: 1.0, z: 1.6, degrees: 190, clip: 'idle' }],
  crane: [{ x: 0.72, z: 0.32, degrees: 180, clip: 'haul' }],
};

/** Metres from the middle of a house to where somebody can crouch before its front wall. */
const FRONT: Record<string, number> = { hut: 5.4, longhouse: 10.2, hall: 13.4 };

/** Where nobody hides in the raid: what the drakes set on fire, and the two whom the story puts on the fishers' deck. [x, y, z, metres to keep away] */
export const KEPT = [[-1596.5, 283.4, 524.5, 3.2], [-1610, 283.4, 517, 3.2], [-1605.4, 283.4, 520.6, 2.2], [-1596.6, 283.4, 522.6, 2.2]] as const;
/** Things too long to be a point. */
const BULKY = new Set(['table', 'bench', 'boat', 'logs', 'laundry', 'crane', 'rack']);

/** Who lives where. Everybody has either a post or a round. */
function peopleOf(items: readonly Placed[], ledges: readonly Ledge[]): { posts: Post[]; rounds: Round[]; shelters: THREE.Vector3[]; goats: THREE.Vector3[] } {
  const posts: Post[] = [], rounds: Round[] = [], random = rng(5);
  const [great, south] = ['great', 'south'].map((name) => ledges.filter((l) => l.spire === SPIRES[name]));
  const lived = [great![0]!, great![1]!, great![2]!, south![0]!, south![1]!];
  const near = (p: THREE.Vector3) => lived.some((l) => Math.abs(p.y - l.y) < 3 && Math.hypot(p.x - l.point((l.near + l.far) / 2, 4).x, p.z - l.point((l.near + l.far) / 2, 4).z) < 46);
  const at = new THREE.Vector3(), turn = new THREE.Quaternion(), size = new THREE.Vector3(), begins = new THREE.Vector3().setFromMatrixPosition(QUAY_AT);
  for (const { piece, matrix } of items) {
    if (!WORK[piece]) continue;
    matrix.decompose(at, turn, size);
    // The crane where the story begins has the story's own people
    if (!near(at) || (piece === 'crane' && at.distanceTo(begins) < 12)) continue;
    const heading = new THREE.Euler().setFromQuaternion(turn, 'YXZ').y;
    for (const { x, z, degrees, clip, holds } of WORK[piece]) posts.push({ at: new THREE.Vector3(x, 0, z).applyMatrix4(matrix), heading: heading + THREE.MathUtils.degToRad(degrees), clip, holds });
  }
  const quay = (left: number, out: number) => new THREE.Vector3(left, 0, out).applyMatrix4(QUAY_AT);
  // On the fishers' deck: one leans on the rail, and one brings crates from the store to the landing table and back
  posts.push({ at: quay(6.9, 5.22), heading: QUAY_TURN + 0.05, clip: 'lean' });
  rounds.push({ way: [quay(2.4, -1.1), quay(3.9, 1.6), quay(5.9, 3.2)], holds: 'crate', rest: 5 }, { way: [quay(11.9, 2.7), quay(16.2, 3)], holds: 'bucket', rest: 7 });
  for (const ledge of lived.slice(1)) {
    const along = (share: number) => ledge.near + (ledge.far - ledge.near) * share, walk = (from: number, to: number) => Array.from({ length: 13 }, (_, i) => ledge.point(along(from + ((to - from) * i) / 12), 7.75));
    const out = (share: number, d = 0) => ({ at: ledge.point(along(share), 8.72), heading: ledge.angle(along(share)) + d });
    // Every ledge has its own at the rail: somebody who fishes, somebody who keeps watch, somebody who just leans on it
    const job = lived.indexOf(ledge) % 3;
    posts.push({ ...out(0.27 + random() * 0.05), clip: job === 1 ? 'angle' : 'lean', ...(job === 1 && { holds: 'rod' as const }) }, { ...out(0.72), clip: job === 2 ? 'lean' : 'lookout' });
    const pair = ledge.point(along(0.57), 6.6), beside = ledge.point(along(0.57) + 0.95, 6.9), toward = Math.atan2(beside.x - pair.x, beside.z - pair.z);
    posts.push({ at: pair, heading: toward, clip: 'talk' }, { at: beside, heading: toward + Math.PI, clip: 'listen' });
    // Up to the step in the deck, on whose small stair nobody carries anything
    const half = ledge.bays > 4 ? ledge.step / ledge.bays - 0.04 : 0.94;
    rounds.push({ way: walk(0.05, half), holds: (['bucket', 'crate', 'basket'] as const)[Math.floor(random() * 3)], rest: 4 });
  }
  // Along the front of every house, clear of its steps, of whatever stands there and of each other
  const solid = items.flatMap(({ piece, matrix }) => (GROUPS[piece as keyof typeof GROUPS] ?? [[piece, 0, 0, 0]]).filter(([name]) => !FRONT[name] && !/^(deck|rail|stair)/.test(name))
    .map(([name, x, y, z]) => ({ at: new THREE.Vector3(x, y, z).applyMatrix4(matrix), room: BULKY.has(name) ? 1.45 : 0.85 })));
  solid.push(...KEPT.map(([x, y, z, room]) => ({ at: new THREE.Vector3(x, y, z), room })));
  const shelters: THREE.Vector3[] = [];
  for (const { piece, matrix } of items) {
    if (!FRONT[piece]) continue;
    for (const out of [0, 0.9, 1.6]) for (const x of [1.6, -1.6, 2.5, -2.5, 3.4, -3.4]) {
      const spot = new THREE.Vector3(x, 0, FRONT[piece] + out).applyMatrix4(matrix);
      if (solid.every((o) => Math.abs(o.at.y - spot.y) > 2 || Math.hypot(o.at.x - spot.x, o.at.z - spot.z) > o.room)) shelters.push(spot);
    }
  }
  const goats = [quay(-7.9, 1.4), quay(-6.4, -2), ...[1, 3].flatMap((i) => [0.4, 0.47].map((share, k) => { const l = lived[i]!; return l.point(l.near + (l.far - l.near) * share, 5.4 + k * 0.5); }))];
  return { posts, rounds, shelters, goats };
}

/** Where a lantern's flame hangs, from the foot of its post. */
const FLAME = new THREE.Vector3(0, 2.17, 0.75);
/** Pieces of the plain kit that have a better model for whoever stands next to them. */
const CLOSE = new Set(['deck', 'rail', 'stair', 'lantern', 'rack']);
/** Metres up to which those are drawn. The box of a lantern belongs to its close model. */
const WITHIN = 8;

const seen = new THREE.Vector3();

/** Skarhold: the village of plate 10, on terraces round four spires in zone B. */
export async function buildSkarhold(): Promise<WorldPart> {
  const [kit, near, houses, props, models, goat] = await Promise.all([loadKit('arch_timber'), loadKit('arch_near'), loadKit('arch_house'), loadKit('arch_props'), Folk.models(['villager_a', 'villager_b', 'villager_d', 'villager_c']), Goats.model()]);
  composeGroups(near, props);
  near.cloth.positionNode = swaying(attribute<'float'>('slack', 'float') as unknown as THREE.Node<'float'>);
  const object = new THREE.Group();
  let village: Buildings[] = [], shade: THREE.Mesh, cranes: Cranes, folk: Folk | undefined, herd: Goats | undefined, gulls: Gulls | undefined;
  return {
    object,
    *erect() {
      // Only now is the terrain in place to be measured
      const { items, cloth, washing, nets, heaps, quay, ledges } = yield* layOut(new Surveyor(object.parent));
      yield;
      LAMPS.add(items.filter((i) => i.piece === 'lantern').map((i) => ({ at: FLAME.clone().applyMatrix4(i.matrix), strength: 4 })));
      // The fire under the tar pot
      LAMPS.add(quay.filter((i) => i.piece === 'boatyard').map((i) => ({ at: new THREE.Vector3(0.9, 0.42, 1.65).applyMatrix4(i.matrix), strength: 1.6 })));
      // What stands on the fishers' deck is drawn as four things, so that only the nearest needs its finest models
      for (const [i, [left, out]] of CORNERS.entries()) {
        yield;
        const middle = new THREE.Vector3(left, 0, out), local = new THREE.Matrix4().makeTranslation(-left, 0, -out).multiply(FROM_QUAY);
        const own = quay.filter(({ matrix }) => {
          const { x, z } = new THREE.Vector3().setFromMatrixPosition(matrix).applyMatrix4(FROM_QUAY);
          const far = CORNERS.map(([l, o]) => Math.hypot(x - l, z - o));
          return far.indexOf(Math.min(...far)) === i;
        });
        composeQuay(near, props, `quay_${i}`, own.map(({ piece, matrix }) => ({ piece, matrix: local.clone().multiply(matrix) })));
        items.push({ piece: `quay_${i}`, matrix: QUAY_AT.clone().multiply(new THREE.Matrix4().makeTranslation(middle)) });
      }
      yield;
      const things = items.filter((i) => DRESSING.has(i.piece) || i.piece.startsWith('quay')), winches = items.filter((i) => i.piece === 'crane');
      const plain = items.filter((i) => !things.includes(i) && i.piece !== 'crane');
      const boxes = items.filter((i) => i.piece === 'lantern').map((i) => ({ piece: 'lamp', matrix: i.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 2.0, 0.75)) }));
      // All that stands on the fishers' deck throws its sharp shadow as one shape
      const onQuay = (piece: string) => piece.startsWith('quay'), stands = items.filter((i) => onQuay(i.piece)), centre = new THREE.Vector3().setFromMatrixPosition(QUAY_AT);
      shade = new THREE.Mesh(mergeGeometries([near, props].map((k) => mergePieces(k, stands.filter((i) => k.has(i.piece)), 1, centre)))!, CASTER);
      shade.name = 'quay_shadow';
      shade.position.copy(centre);
      shade.geometry.computeBoundingSphere();
      shade.castShadow = true;
      shade.layers.set(HERO_LAYER);
      shade.frustumCulled = false;
      object.add(shade);
      const standing: Buildings[] = [];
      for (const put of [
        () => Buildings.rise(kit, plain, [24, 120], { close: [{ kit: near, pieces: CLOSE, within: WITHIN }, { kit: houses, pieces: new Set(['hut', 'longhouse', 'shed']), within: 5 }] }),
        () => Buildings.rise(near, [...things.filter((i) => near.has(i.piece)), ...winches], [2.5, 26], { hideAt: 90, shaded: onQuay }),
        () => Buildings.rise(props, things.filter((i) => props.has(i.piece)), [2.5, 20], { hideAt: 70, slight: true, shaded: onQuay }),
        // The simplest model of the box has lost its frame, so the middle one serves as far as this goes
        () => Buildings.rise(props, boxes, [3, 99], { until: WITHIN + 1, slight: true }),
        () => Buildings.rise(near, heaps, [6, 20], { hideAt: 60, slight: true, material: netMaterial(false) }),
      ]) {
        yield;
        standing.push(yield* put());
      }
      yield;
      const middle = new THREE.Vector3().setFromMatrixPosition(nets[0]!.matrix);
      const hung = new THREE.Mesh(mergePieces(near, nets, 0, middle, 'line'), netMaterial(true));
      hung.position.copy(middle);
      const chimneys = items.filter((i) => CHIMNEYS[i.piece]).map((i) => CHIMNEYS[i.piece]!.clone().applyMatrix4(i.matrix));
      yield;
      const flying = flags(kit, cloth);
      yield;
      const drying = flags(near, washing, 0, 'line');
      yield;
      cranes = new Cranes(near, props, winches.map((i) => i.matrix));
      object.add(...standing, cranes, hung, flying, drying, LAMPS.halos());
      new SmokeColumns(chimneys, { size: 1.3, high: 24, life: 15, white: 0.68, cover: 0.54, puffs: 6, grow: 10, carried: 0.22 });
      yield;
      // Rail posts, lantern posts and ridges of the lower village
      const { posts, rounds, shelters, goats } = peopleOf([...items, ...quay], ledges);
      const perches = [...ledges[0]!.items, ...ledges[1]!.items, ...ledges[2]!.items].flatMap((i) => {
        const top = i.piece === 'rail' ? [-2, 1.27, 0] : i.piece === 'lantern' ? [0, 2.96, 0] : i.piece === 'flagpole' ? [0, 9.58, 0] : i.piece === 'crane' ? [0, 9.75, 9.4] : undefined;
        return top ? [new THREE.Vector3(...(top as [number, number, number])).applyMatrix4(i.matrix)] : [];
      }).filter((p) => posts.every(({ at }) => Math.hypot(at.x - p.x, at.z - p.z) > 1.6));
      yield;
      object.add(gulls = new Gulls(perches, [new THREE.Vector3(3, 2, 34).applyMatrix4(QUAY_AT)], 22));
      yield;
      yield* Folk.rehearse(models);
      object.add(folk = new Folk(models, props, posts, rounds, shelters));
      yield;
      object.add(herd = new Goats(goat, goats));
      village = standing;
    },
    update(camera, time) {
      windTime.value = time;
      folk?.update(time, camera);
      herd?.update(time, camera);
      gulls?.update(time, camera);
      for (const part of village) part.update(camera);
      const { center, radius } = shade.geometry.boundingSphere!;
      shade.visible = camera.position.distanceTo(seen.copy(center).add(shade.position)) < radius + SHARP;
      cranes.update(time, camera);
    },
  };
}

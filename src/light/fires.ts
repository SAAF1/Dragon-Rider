import * as THREE from 'three/webgpu';
import { atan, clamp, dot, float, Fn, length, max, sqrt, vec3 } from 'three/tsl';
import { shared } from './shared';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** One big light that belongs to the world: anything that burns along a line, or at a point when both ends are the same. */
export class Fire {
  readonly from = shared(new THREE.Vector3());
  readonly to = shared(new THREE.Vector3());
  /** Light given off by each metre of its length. */
  readonly glow = shared(new THREE.Color(0, 0, 0));
  /** Metres from its middle to its edge. A point gives as much as a line this long. */
  readonly size = shared(10);
  /** How much the mist round it glows. */
  readonly haze = shared(1);

  set(from: THREE.Vector3, to: THREE.Vector3, size: number): this {
    this.from.value.copy(from);
    this.to.value.copy(to);
    this.size.value = size;
    return this;
  }

  /** The point of the line nearest to p. */
  private nearest(p: Vec3): Vec3 {
    const along = this.to.sub(this.from);
    return this.from.add(along.mul(clamp(dot(p.sub(this.from), along).div(max(dot(along, along), 1)), 0, 1))) as Vec3;
  }

  /** What reaches a surface at p facing n. Without n, what reaches a point from all sides. */
  on(p: Vec3, n?: Vec3): Vec3 {
    const way = this.nearest(p).sub(p).toVar(), far = sqrt(dot(way, way).add(this.size.mul(this.size))).toVar();
    const long = max(length(this.to.sub(this.from)), this.size);
    // Close to a line its light fades with distance, far from it with distance squared
    const strength = long.div(far.mul(sqrt(far.mul(far).add(long.mul(long)))));
    const facing = n ? max(dot(n, way).div(far).mul(0.85).add(0.15), 0) : float(1);
    return vec3(this.glow as unknown as Vec3).mul(strength.mul(long)).mul(facing) as Vec3;
  }

  /** Where a line of sight passes it closest: how far along the line, and how far beside the fire. */
  passes(eye: Vec3, way: Vec3): { along: Float; aside: Float } {
    let at = max(dot(this.nearest(eye).sub(eye), way), 0) as Float;
    for (let i = 0; i < 3; i++) at = max(dot(this.nearest(eye.add(way.mul(at)) as Vec3).sub(eye), way), 0) as Float;
    const p = eye.add(way.mul(at)).toVar() as unknown as Vec3;
    return { along: at, aside: length(this.nearest(p).sub(p)) as Float };
  }

  /** Light that thin mist between the eye and a point catches from it: the glow round a fire. */
  halo(eye: Vec3, way: Vec3, far: Float): Vec3 {
    // Where the line of sight passes nearest: twice from one line to the other is close enough
    let at = clamp(dot(this.nearest(eye).sub(eye), way), 0, far) as Float;
    for (let i = 0; i < 2; i++) at = clamp(dot(this.nearest(eye.add(way.mul(at)) as Vec3).sub(eye), way), 0, far) as Float;
    const middle = this.nearest(eye.add(way.mul(at)) as Vec3), along = dot(middle.sub(eye), way).toVar();
    const aside = max(length(middle.sub(eye.add(way.mul(along)))), this.size.mul(0.7)).toVar();
    const long = max(length(this.to.sub(this.from)), this.size);
    const caught = atan(far.sub(along).div(aside)).add(atan(along.div(aside))).div(aside);
    // A torch lights a small ball of mist, a burning ship half the bay
    const reach = clamp(this.size.div(7), 0.12, 1).mul(this.haze);
    return vec3(this.glow as unknown as Vec3).mul(caught.mul(long).mul(long.div(long.add(aside))).mul(reach)) as Vec3;
  }
}

const sum = (fires: Fire[], of: (f: Fire) => Vec3): Vec3 => Fn(() => fires.map(of).reduce((a, b) => a.add(b) as Vec3))() as unknown as Vec3;

/** The few lights big enough to colour rock, cloud and mist around them. */
export const FIRES = {
  beacon: new Fire(),
  lightning: new Fire(),
  /** Free for whatever burns near the player: breath, a burning ship, a hatching egg. */
  near: new Fire(),
};
const ALL = Object.values(FIRES);
/** shade: the shadow that the near one throws here, if known. */
export const fireOn = (p: Vec3, n?: Vec3, shade?: Float): Vec3 => sum(ALL, (f) => (shade && f === FIRES.near ? f.on(p, n).mul(shade) as Vec3 : f.on(p, n)));
export const fireHalo = (eye: Vec3, way: Vec3, far: Float): Vec3 => sum(ALL, (f) => f.halo(eye, way, far));

const chance = (n: number) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
/** Seconds in which at most one stroke falls. */
const TURN = 4.7;
let placed = -1;
const VIOLET = new THREE.Color(0.5, 0.42, 1), STEEL = new THREE.Color(0.5, 0.64, 1);

/** Brightness of a stroke, seconds after it falls: a flash, a weaker second one, and an afterglow. Never faster than two in a second. */
export const flash = (since: number): number => since < 0 ? 0 : Math.min(since / 0.03, 1) * Math.exp(-since * 9) + (since > 0.34 ? 0.55 * Math.min((since - 0.34) / 0.04, 1) * Math.exp(-(since - 0.34) * 5) : 0);

/** The last stroke that a scene called down, and when it was first seen. */
let called: { from: THREE.Vector3; to: THREE.Vector3; sheet: boolean; power: number; at?: number } | undefined;
/** A great bolt falls here, and lights rock, cloud and mist all round. The storm's own strokes wait until it has gone, and so does the next call.
 * power: how much light it gives. sheet: violet light inside the clouds, without a bolt to be seen. A bolt takes over from it.
 */
export function callDown(from: THREE.Vector3, to: THREE.Vector3, sheet = false, power = 1): void {
  if (!called || (called.sheet && !sheet)) called = { from: from.clone(), to: to.clone(), sheet, power };
}

/** A stroke in a fight in the storm: it falls now, whatever else does. size: how far round it the clouds light up. */
let struck: { from: THREE.Vector3; to: THREE.Vector3; at: number; power: number; size: number } | undefined;
export function summon(from: THREE.Vector3, to: THREE.Vector3, at: number, power = 1, size = 40): void {
  struck = { from: from.clone(), to: to.clone(), at, power, size };
}

/** Lightning inside the clouds round the eye, as often as the storm is strong. calm: a slow swell of light in place of flashes. */
export function strike(eye: THREE.Vector3, clock: number, storm: number, calm: boolean): void {
  if (called) {
    const since = clock - (called.at ??= clock);
    if (since >= 0 && since < 1.4) {
      // A bolt itself is drawn, so the mist round it need not glow like a pillar
      FIRES.lightning.haze.value = called.sheet ? 0.4 : 0.16;
      FIRES.lightning.set(called.from, called.to, called.sheet ? 90 : 45).glow.value.copy(called.sheet ? VIOLET : STEEL).multiplyScalar((calm ? Math.exp(-(((since - 0.5) / 0.35) ** 2)) * 0.25 : flash(since)) * 22 * called.power);
      placed = -1; // the storm finds itself a new place afterwards
      return;
    }
    called = undefined;
    FIRES.lightning.haze.value = 1;
  }
  const age = struck ? clock - struck.at : -1;
  if (struck && age >= 0 && age < 0.9) {
    FIRES.lightning.haze.value = 0.16;
    FIRES.lightning.set(struck.from, struck.to, struck.size).glow.value.copy(VIOLET).multiplyScalar((calm ? Math.exp(-(((age - 0.4) / 0.25) ** 2)) * 0.25 : flash(age)) * 1.5 * struck.power);
    placed = -1;
    return;
  }
  if (struck) {
    struck = undefined;
    FIRES.lightning.haze.value = 1;
  }
  const { lightning } = FIRES, turn = Math.floor(clock / TURN), falls = chance(turn) < (storm - 0.45) * 1.7;
  const since = clock - turn * TURN - chance(turn + 0.3) * (TURN - 2);
  const bright = !falls ? 0 : calm ? Math.exp(-(((since - 1) / 0.6) ** 2)) * 0.25 : flash(since);
  lightning.glow.value.copy(VIOLET).multiplyScalar(bright * 26);
  if (turn === placed) return; // it stays where it fell, however the player moves
  placed = turn;
  const angle = chance(turn + 0.6) * Math.PI * 2, far = 900 + 1500 * chance(turn + 0.8), low = new THREE.Vector3(eye.x + Math.sin(angle) * far, Math.max(eye.y - 650, 650), eye.z + Math.cos(angle) * far);
  lightning.set(low, low.clone().add(new THREE.Vector3(260 * chance(turn + 0.1), 420, 260 * chance(turn + 0.2))), 90);
}

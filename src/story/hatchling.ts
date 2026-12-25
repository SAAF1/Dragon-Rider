import * as THREE from 'three/webgpu';
import type { Dragon } from '../dragon/dragon';
import type { Turns } from '../dragon/flight';
import { foldWings } from '../dragon/fold';
import { Footing, type Lying } from '../dragon/footing';
import { wrap } from '../physics/flightModel';

/** What the hatchling is doing, each from 0 to 1. They mix, and ease in and out by themselves. */
export interface Feelings { /** Head on one side. */ tilt: number; /** Low on its belly. */ crouch: number; /** Rolled up to sleep. */ curl: number; shake: number; /** Mouth open. */ gape: number; /** Head thrown forward. */ peck: number; /** Wings half open. */ flutter: number; /** A grown one's wings raised and held open, moving only as it breathes. */ mantle: number; /** A grown one lets its head down, to be touched. */ bow: number }
const CALM: Feelings = { tilt: 0, crouch: 0, curl: 0, shake: 0, gape: 0, peck: 0, flutter: 0, mantle: 0, bow: 0 };
/** Walking speed and the metres that all four feet cover in one round, for a scout. Smaller ones take shorter, quicker steps. */
const PACE = 2.0, STEP = 1.5;
/** The newly hatched one has a body of its own, with shorter legs. Vael outgrows it at this age, which falls between two meals. */
const YOUNG_UNTIL = 0.2, YOUNG_STEP = 1.35;
/** Its legs folded under it, in degrees from the hip down, and how far its body sinks for a scout. */
const LYING: Lying = { front: [44, -86, 42], rear: [-40, 76, -48, 12], drop: 0.65 }, YOUNG_LYING: Lying = { front: [30, -62, 32], rear: [-22, 40, -22, 4], drop: 0.56 };
/** Radians a second that a scout can turn on the spot. */
const TURNING = 1.15;
/** Scale of a hatchling, where a scout is 1: about 0.9 m from nose to tail, like a big cat. */
const NEWBORN = 0.13;
/** The same for a soarer, who is as grown as 2. */
const SOARER = 1.12;

/** Bones along its back, and metres from each to the skin above it on a scout. */
const CREST = [['head', 0.42], ['neck_04', 0.34], ['neck_03', 0.34], ['neck_02', 0.38], ['neck_01', 0.44], ['spine_04', 0.55], ['spine_03', 0.6], ['spine_02', 0.55], ['tail_01', 0.36], ['tail_03', 0.24], ['tail_05', 0.16]] as const;

const spot = new THREE.Vector3(), ahead = new THREE.Vector3();

/** Newly hatched Vael on the ground: walks to places, looks at things and shows feelings. */
export class Hatchling {
  readonly at = new THREE.Vector3();
  heading = 0;
  /** Height of the ground under it. Scenes only say roughly how high it is; within a hand's breadth of the ground it stands on it. */
  floor?: number;
  private sink = 0;
  /** What it wants to show now. */
  readonly wants: Feelings = { ...CALM };
  /** Where it is going, and what it looks at. */
  goal?: THREE.Vector3;
  watch?: THREE.Vector3;
  shown = false;
  /** How grown: 0 just hatched, 1 a scout that can carry Kael. It eases towards this. */
  age = 0;
  private grown = 0;
  private hop?: { from: THREE.Vector3; to: THREE.Vector3; t: number; long: number };
  private readonly now: Feelings = { ...CALM };
  private readonly turns: Turns = {};
  private readonly footing = new Footing();
  /** Whose legs, and at what age, the footing has measured. */
  private measured = '';
  private down = 0;
  private stride = 0;
  /** Metres a second. */
  private going = 0;
  private gait = 0;
  private lookY = 0;
  private lookX = 0;

  private readonly eyes = { y: 0, x: 0, toY: 0, toX: 0, next: 0 };
  private readonly lids = { at: 2, shut: 0 };

  /** grown is the dragon that will carry Kael, and young the model of a hatchling. Without it, grown is shrunk. */
  constructor(private readonly grownDragon: Dragon, private young?: Dragon) {}

  /** The model of a hatchling has come. */
  bear(young: Dragon): void {
    young.place(undefined, undefined, false);
    this.young = young;
  }

  private get isYoung(): boolean {
    return !!this.young && this.grown < YOUNG_UNTIL;
  }

  /** The body that is on stage. */
  private get dragon(): Dragon {
    return this.isYoung ? this.young! : this.grownDragon;
  }

  hide(): void {
    this.shown = false;
    this.grownDragon.place(undefined, undefined, false);
    this.young?.place(undefined, undefined, false);
  }

  put(at: THREE.Vector3, heading: number, age = 0): void {
    this.age = this.grown = age;
    this.hop = undefined;
    this.at.copy(at);
    this.floor = undefined;
    this.sink = 0;
    this.heading = heading;
    this.goal = this.watch = undefined;
    Object.assign(this.wants, CALM);
    Object.assign(this.now, CALM);
    this.shown = true;
    this.down = 0;
    this.footing.reset();
  }

  get walking(): boolean {
    return !!this.goal || !!this.hop;
  }

  /** Scale, where a scout is 1. */
  get size(): number {
    return this.grown > 1 ? 1 + (SOARER - 1) * (this.grown - 1) : NEWBORN + (1 - NEWBORN) * this.grown;
  }

  /** Metres from its middle to the tip of its nose. */
  get nose(): number {
    return 3.1 * this.size + 0.1;
  }

  /** Leap at a place on the ground. */
  pounce(to: THREE.Vector3): void {
    this.hop = { from: this.at.clone(), to: to.clone().setY(this.at.y), t: 0, long: 0.42 + 0.25 * this.size };
    this.goal = undefined;
  }

  /** Where its mouth is, roughly. */
  mouth(out: THREE.Vector3): THREE.Vector3 {
    const socket = this.dragon.socket('socket_breath_origin');
    return socket ? socket.getWorldPosition(out) : out.copy(this.at).setY(this.at.y + 0.2);
  }

  /** Between the eyes, for the camera and for whoever looks at Vael. */
  face(out: THREE.Vector3): THREE.Vector3 {
    const head = this.dragon.object.getObjectByName('head')!, { size, isYoung } = this;
    head.getWorldPosition(out);
    return this.mouth(ahead).sub(out).multiplyScalar(isYoung ? 0.35 : 0.3).add(out).setY(out.y + (isYoung ? 0.62 : 0.12) * size);
  }

  /** 0 is the finest model. */
  detail(level: number): void {
    this.dragon.detail(level);
  }

  /** How big the head is beside a person's. */
  get headSize(): number {
    return this.isYoung ? 0.74 : 2.6 * this.size;
  }

  /** Two places on its crest, from the horns down the neck and back, that static leaps between. */
  crest(from: THREE.Vector3, to: THREE.Vector3): void {
    const first = Math.floor(Math.random() ** 1.6 * (CREST.length - 2)), last = Math.min(first + 1 + Math.floor(Math.random() * 3), CREST.length - 1);
    for (const [i, out] of [[first, from], [last, to]] as const) {
      const [name, up] = CREST[i]!, lift = up * this.size * (this.isYoung ? 1.7 : 1);
      this.dragon.socket(name)?.getWorldPosition(out);
      out.x += (Math.random() - 0.5) * lift; out.y += lift * (0.8 + Math.random() * 0.4); out.z += (Math.random() - 0.5) * lift;
    }
  }

  /** Heights of its toes, for tests. */
  get paws(): number[] {
    const out: number[] = [];
    this.dragon.object.traverse((bone) => { if (/(foot|toe)/.test(bone.name) && (bone as THREE.Bone).isBone) out.push(bone.getWorldPosition(spot).y); });
    return out;
  }

  update(dt: number, time: number): void {
    if (!this.shown) return;
    const { now, wants, at, turns } = this;
    this.grown += (this.age - this.grown) * (1 - Math.exp(-1.3 * dt));
    if (Math.abs(this.age - this.grown) < 0.002) this.grown = this.age;
    const { size, isYoung } = this, quick = PACE * Math.sqrt(size);
    let up = 0;
    const follow = (rate: number) => 1 - Math.exp(-rate * dt);
    for (const key of Object.keys(now) as (keyof Feelings)[]) now[key] += (wants[key] - now[key]) * follow(key === 'peck' || key === 'gape' || key === 'shake' ? 16 : 5);
    // Tonnes take their time to lie down and to get up
    const under = Math.max(now.crouch * (isYoung ? 0.55 : 0.6), now.curl), most = dt * 1.7 / Math.sqrt(size);
    this.down += THREE.MathUtils.clamp(under - this.down, -most, most);

    let pace = 0;
    const face = this.hop?.to ?? this.goal ?? this.watch;
    const { hop } = this;
    if (hop) {
      hop.t = Math.min(hop.t + dt / hop.long, 1);
      at.lerpVectors(hop.from, hop.to, hop.t);
      up = 4 * (0.28 + 0.5 * size) * hop.t * (1 - hop.t);
      if (hop.t >= 1) this.hop = undefined;
    } else if (this.goal) {
      const dx = this.goal.x - at.x, dz = this.goal.z - at.z, left = Math.hypot(dx, dz);
      if (left < 0.04) this.goal = undefined;
      else {
        // It gathers way and loses it again: the heavier, the longer that takes
        const gather = quick * (isYoung ? 9 : 1.6);
        this.going = Math.min(this.going + gather * dt, quick, Math.sqrt(2 * gather * left) + 0.06 * quick);
        pace = Math.min(this.going, left / Math.max(dt, 1e-3));
        at.x += (dx / left) * pace * dt; at.z += (dz / left) * pace * dt;
      }
    }
    if (!this.goal) this.going = 0;
    const off = face ? wrap(Math.atan2(face.x - at.x, face.z - at.z) - this.heading) : 0;
    // The body only turns when the neck cannot reach
    if (this.goal || Math.abs(off) > 0.5) {
      const most = (TURNING / Math.sqrt(size)) * dt;
      this.heading += THREE.MathUtils.clamp(off * follow(this.goal ? 5 : 2.4), -most, most);
    }
    this.gait += ((pace > 0.05 ? 1 : 0) - this.gait) * follow(9);
    this.stride += pace * dt;
    const look = this.watch;
    const wantY = look ? THREE.MathUtils.clamp(wrap(Math.atan2(look.x - at.x, look.z - at.z) - this.heading) * 57.3, -75, 75) : 0;
    const wantX = look ? THREE.MathUtils.clamp(Math.atan2(look.y - at.y - (isYoung ? 2.45 : 2.15) * size, Math.hypot(look.x - at.x, look.z - at.z)) * 57.3, -40, 62) : 0;
    this.lookY += (wantY * (1 - now.curl) - this.lookY) * follow(6);
    this.lookX += (wantX * (1 - now.curl) - this.lookX) * follow(6);

    const other = isYoung ? this.grownDragon : this.young;
    if (other?.object.visible) other.place(undefined, undefined, false);
    // Not at once, or it would jump from stone to stone
    const gap = (this.floor ?? at.y) - at.y, wanted = gap * (1 - THREE.MathUtils.smoothstep(Math.abs(gap), 0.12 + 0.2 * size, 0.2 + 0.3 * size));
    this.sink += (wanted - this.sink) * follow(9);
    if (isYoung) {
      this.poseYoung(dt, time, up);
      return;
    }
    const breath = Math.sin(time * 2.6), sleep = now.curl;
    const wag = Math.sin(time * 3.1) * (1 - sleep), shiver = Math.sin(time * 34) * now.shake;
    const set = (name: string, x: number, y: number, z: number) => { turns[name] = [x, y, z]; };
    set('root', 0, 0, shiver * 7);
    set('jaw', -3.5 + 26 * now.gape, 0, 0);
    // Looking up is a negative turn about x, as in FlyingBody
    for (let i = 1; i <= 4; i++) set(`neck_0${i}`, -this.lookX * 0.13 - 7 + now.peck * 15 + now.bow * 15 + sleep * 15 + breath * 0.5, this.lookY * 0.16 + sleep * 27, shiver * 4 + now.tilt * 3);
    set('head', -this.lookX * 0.3 + 20 - now.peck * 12 - now.bow * 34, this.lookY * 0.34 + sleep * 18, now.tilt * 27 + shiver * 8);
    for (let i = 1; i <= 8; i++) set(`tail_0${i}`, (i < 3 ? 6 : -4) + (i < 4 ? 2.6 * this.down : 0), wag * (4 + i) * (0.6 + this.gait * 0.5) - sleep * 21, 0);
    const open = Math.max(now.flutter, up > 0 ? 1 : 0) * (0.75 + 0.25 * Math.sin(time * (6 + 11 * Math.max(1 - this.grown, 0))));
    const fold = 1 - Math.max(open, now.mantle * (0.95 + 0.04 * Math.sin(time * 1.35) + 0.02 * Math.sin(time * 2.9))) * 0.8, raised = (1 - fold) / 0.8;
    foldWings(turns, 'grown', fold, { shoulder: raised * 26 + shiver * 3 + breath * 0.7 }, this.down);
    this.stand(this.dragon, LYING, STEP, up, dt, fold);
  }

  /**
   * The hatchling's own model rests on four bent legs with half folded wings, so its poses are small turns away from that.
   * Its eyes get there first and the head follows; it blinks, and everything about it is a little too big and too quick.
   */
  private poseYoung(dt: number, time: number, up: number): void {
    const { now, turns, size, eyes, lids } = this, { sin, max, min } = Math;
    const sleep = now.curl, awake = 1 - sleep, shiver = sin(time * 34) * now.shake;
    const set = (name: string, x: number, y: number, z: number) => { turns[name] = [x, y, z]; };
    const breath = sin(time * (sleep > 0.5 ? 1.7 : 3.4));
    const a = (this.stride / (YOUNG_STEP * size)) * Math.PI * 2, walk = this.gait;

    // Glances: the eyes jump, never glide
    if (time > eyes.next || time < eyes.next - 5) {
      eyes.next = time + 0.5 + Math.random() * 1.9;
      eyes.toY = (Math.random() - 0.5) * 13;
      eyes.toX = (Math.random() - 0.5) * 7;
    }
    const jump = 1 - Math.exp(-28 * dt);
    eyes.y += (eyes.toY - eyes.y) * jump;
    eyes.x += (eyes.toX - eyes.x) * jump;
    const [aheadY, aheadX] = [THREE.MathUtils.clamp(this.lookY * 0.16 + eyes.y, -16, 16), THREE.MathUtils.clamp(-this.lookX * 0.12 + eyes.x, -9, 9)];
    // Both turn in towards what is in front of its nose
    set('eye_L', aheadX, aheadY - 9, 0);
    set('eye_R', aheadX, aheadY + 9, 0);

    set('root', 0, 0, shiver * 6 + sin(a) * 2.5 * walk);
    set('spine_02', breath * 0.7, 0, 0);
    set('spine_04', -breath * 0.5 + now.crouch * 5, sin(a) * 4 * walk, 0);
    set('jaw', 14 * now.gape, 0, 0);
    const nod = sin(a * 2 + 0.6) * 1.6 * walk;
    for (let i = 1; i <= 4; i++) set(`neck_0${i}`, -this.lookX * 0.13 + now.peck * 10 + sleep * 7 + breath * 0.4 + nod * 0.5, this.lookY * 0.15 + sleep * 13, shiver * 4 + now.tilt * 4);
    set('head', -this.lookX * 0.36 - now.peck * 8 - now.gape * 7 - nod * 2, this.lookY * 0.30 + sleep * 12, now.tilt * 21 + sleep * 12 + shiver * 9);
    const wag = sin(time * (4 + 3 * now.flutter)) * awake;
    for (let i = 1; i <= 8; i++) set(`tail_0${i}`, (i < 4 ? 2 : -3) * awake - sin(time * 1.3 - i * 0.5) * 1.5 * awake, wag * (2 + i * 1.1) * (0.55 + 0.6 * walk + 0.4 * now.flutter) - sleep * 20, 0);

    // Wings: folded closer when calm, thrown open when excited or in the air. It cannot fly, but it does not know that
    const open = min(max(now.flutter, up > 0 ? 1 : 0), 1), beat = sin(time * 19) * open, rest = 1 - open;
    foldWings(turns, 'young', rest, { shoulder: 15 * open - 8 * sleep + beat * 19 + shiver * 4 + breath * 0.8, beat: beat * 8, sweep: [-18 * open, -18 * open, -34 * open], spread: -4 * open });

    const { young } = this;
    this.stand(young!, YOUNG_LYING, YOUNG_STEP, up, dt, rest);

    // A blink takes a sixth of a second, and sometimes a second one follows at once
    if (time > lids.at + 0.17 || time < lids.at - 9) lids.at = time + (Math.random() < 0.2 ? 0.12 : 1.4 + Math.random() * 3.6);
    const into = (time - lids.at) / 0.17, blink = into > 0 && into < 1 ? sin(into * Math.PI) : 0;
    const heavy = max(sleep * 1.05, now.crouch * 0.18, now.shake * 0.85, now.peck * 0.3);
    lids.shut += (min(heavy, 1) - lids.shut) * (1 - Math.exp(-9 * dt));
    young!.blink(max(blink, lids.shut));
  }

  /** Put its feet on the ground, its weight on its feet, and the whole of it on stage. */
  private stand(dragon: Dragon, lying: Lying, step: number, up: number, dt: number, fold: number): void {
    const { at, heading, size, turns, footing, grown } = this, age = this.isYoung ? 0 : grown;
    const now = `${dragon.name} ${age.toFixed(3)}`, place = () => dragon.stand(spot, heading, turns, age, size, dt, fold);
    if (now !== this.measured) {
      place(); // it takes on its build
      footing.measure((name) => dragon.joint(name));
      if (!this.measured.startsWith(`${dragon.name} `)) footing.reset();
      this.measured = now;
    }
    footing.update(dt, { x: at.x, z: at.z, heading, size, step: step * size, down: this.down, air: up > 0 }, lying, turns);
    const { left, drop, pitch, roll } = footing.body, root = turns.root!;
    root[0] += pitch;
    root[2] += roll;
    spot.set(at.x + left * Math.cos(heading), at.y - drop + up + this.sink, at.z - left * Math.sin(heading));
    place();
  }
}

import * as THREE from 'three/webgpu';
import { Dragon } from '../dragon/dragon';
import { Puppet, type Cue } from '../dragon/puppet';
import { idlePilot, startFlight, type FlightState, type Pilot, type Vec3 } from '../physics/flightModel';
import type { Fight, Fighter } from './fight';
import { fighter } from './fight';
import type { Flames } from './flames';
import { Mind, type Plan } from './mind';

const { clamp, smoothstep, lerp } = THREE.MathUtils;
const v = new THREE.Vector3(), w = new THREE.Vector3(), aim = new THREE.Vector3(), to = new THREE.Vector3();
/** What Ignis-Maw does, and for how long. It never does two of the same after each other. */
type Move = 'prowl' | 'plume' | 'charge' | 'gale' | 'spent' | 'reel' | 'run' | 'lash' | 'act';
const MOVES: Record<Exclude<Move, 'prowl' | 'run' | 'act'>, { warns: number; lasts: number }> = {
  plume: { warns: 1.5, lasts: 2.5 }, charge: { warns: 1.2, lasts: 2.6 }, gale: { warns: 1, lasts: 2.4 }, spent: { warns: 0, lasts: 4 }, reel: { warns: 0, lasts: 3 }, lash: { warns: 0.8, lasts: 0.7 },
};

/** Tells the rules of the fight what the tyrant is up to in their own words. Blows do not change its mind, but for the few that stagger it. */
class TyrantMind extends Mind {
  /** Set by the tyrant. */
  staggered = false;
  constructor() { super(() => 0.5); }
  override become(plan: Plan): void {
    if (plan === 'reel') this.staggered = true;
  }
  tell(plan: Plan, dt: number): void {
    if (this.plan === plan) this.since += dt;
    else { this.plan = plan; this.since = 0; }
  }
  override think(): Pilot { return idlePilot(); }
}

/** What happened, for the scene to answer with sound, words and falling stone. */
export interface TyrantNews { kind: 'roar' | 'plume' | 'charge' | 'gale' | 'lash' | 'ram' | 'reel'; at: THREE.Vector3 }

/**
 * Ignis-Maw. It moves as a scene wants it (see Puppet), but fights by the rules of fight.ts: it has a mind and a mouth, its fire burns, and Vael's fire wears it down.
 * In the open it prowls round Vael and strikes in turn with a fan of fire, a charge and a gale of its wings, each with a warning, and is spent after each. On a course it flees
 * ahead of Vael, lashes its tail at whoever comes too close behind, and tires at the places marked on the way.
 */
export class Tyrant {
  readonly who: Fighter;
  readonly puppet: Puppet;
  readonly news: TyrantNews[] = [];
  move: Move = 'prowl';
  /** Seconds since the move began, its warning included. */
  since = 0;
  /** How hot the fire inside burns, 0..1. */
  heat = 0.3;
  /** 0..1: the rage goes out of it, and with it the fire. */
  calm = 0;
  private readonly mind = new TyrantMind();
  private readonly state: FlightState;
  private before: Move = 'gale';
  private turn = 0;
  private side = 1;
  private rest = 3;
  private guarded = 0;
  private readonly rush = new THREE.Vector3();
  /** The way it flees along, and how far along it is, in metres. */
  private course?: { path: THREE.CatmullRomCurve3; long: number; at: number; tires: readonly number[] } | undefined;
  /** How far ahead of Vael it is on its course, in metres. */
  gap = 60;

  static async load(): Promise<Tyrant> {
    return new Tyrant((await Dragon.flock('ignis_maw', 1))[0]!);
  }

  private constructor(readonly dragon: Dragon) {
    this.puppet = new Puppet(dragon);
    this.state = startFlight({ x: 0, y: 0, z: 0 }, 0, 26);
    this.who = Object.assign(fighter(this.state, this.mind), { bulk: 2.4, tough: 21, stout: true, plume: { reach: 92, wide: 0.24, hurts: 0.85 } });
  }

  get spent(): boolean {
    return this.move === 'spent' || this.move === 'reel';
  }

  put(at: THREE.Vector3, heading: number, speed = 24): void {
    this.puppet.put(at, heading, speed);
    this.course = undefined;
    this.begin('prowl');
    this.rest = 2.5;
    this.follow();
  }

  /** Flee along a closed way round and round. tires: shares of the way at which it has to catch its breath. */
  flee(points: readonly THREE.Vector3[], from: number, tires: readonly number[]): void {
    const path = new THREE.CatmullRomCurve3([...points], true, 'centripetal');
    path.arcLengthDivisions = 600;
    this.course = { path, long: path.getLength(), at: from * path.getLength(), tires };
    this.begin('run');
  }

  /** A place on the course, ahead of where the tyrant is now by so many metres. */
  ahead(metres: number, out = new THREE.Vector3()): THREE.Vector3 {
    const { path, long, at } = this.course!;
    return path.getPointAt((((at + metres) / long) % 1 + 1) % 1, out);
  }

  /** Take it over for a scene: from now on only perform() moves it. */
  act(): void {
    this.begin('act');
  }

  /** Move it as a scene says. */
  perform(cue: Cue, time: number, dt: number): void {
    this.puppet.update(cue, time, dt);
    this.follow();
    this.stoke(dt);
  }

  private begin(move: Move): void {
    this.move = move;
    this.since = 0;
  }

  /** Once per step, before the rules of the fight. */
  update(vael: FlightState, flames: Flames, time: number, dt: number): void {
    this.news.length = 0;
    this.guarded -= dt;
    if (this.move === 'act') return;
    this.since += dt;
    const p = this.puppet, away = to.set(vael.position.x, vael.position.y, vael.position.z).sub(p.at).length();
    if (this.mind.staggered) {
      this.mind.staggered = false;
      if (this.guarded <= 0 && this.move !== 'spent') {
        this.guarded = 9;
        this.begin('reel');
        this.news.push({ kind: 'reel', at: p.at });
        p.going.multiplyScalar(0.4).addScaledVector(to.normalize(), -16);
      }
    }
    if (this.course) this.run(vael, away, time, dt);
    else this.hunt(vael, away, flames, time, dt);
    this.follow();
    this.stoke(dt);
  }

  /** In the open: round the player, and at them. */
  private hunt(vael: FlightState, away: number, flames: Flames, time: number, dt: number): void {
    const { puppet: p, since } = this, { position: q } = vael, speed = Math.max(Math.hypot(vael.air.x, vael.air.z), 14), late = clamp((away - 120) / 100, 0, 1), // left behind: it comes after them with great strokes
      fx = Math.sin(vael.heading), fz = Math.cos(vael.heading);
    const going = w.set(vael.air.x + vael.wind.x, vael.air.y + vael.wind.y, vael.air.z + vael.wind.z).clone();
    // A place beside and ahead of the player: metres on, and to the left
    const spot = (on: number, left: number, up: number) => new THREE.Vector3(q.x + fx * on + fz * left, q.y + up, q.z + fz * on - fx * left);
    if (this.move === 'prowl') {
      this.rest -= dt;
      this.turn += dt * 0.55;
      const sway = Math.sin(this.turn);
      p.update({ at: spot(84 + 12 * Math.cos(this.turn * 1.3), sway * 62, 16 + 12 * Math.sin(this.turn * 0.8)), going, fast: 62 + 48 * late, grip: 26 + 24 * late }, time, dt);
      this.mind.tell('stalk', dt);
      if (this.rest < 0 && away < 190) {
        const next = (['plume', 'charge', 'gale'] as const).filter((m) => m !== this.before);
        this.before = next[Math.floor(Math.random() * next.length)]!;
        this.side = sway > 0 ? 1 : -1;
        this.begin(this.before);
        this.news.push({ kind: 'roar', at: p.at });
      }
      return;
    }
    const { warns, lasts } = MOVES[this.move as 'plume'], share = clamp((since - warns) / lasts, 0, 1), acts = since > warns;
    switch (this.move) {
      case 'plume':
        // It rears up in the player's way, turns its throat on them and sweeps a fan of fire from one side to the other
        this.mind.tell(acts ? 'breathe' : 'warn', dt);
        p.update({ at: spot(66 - 16 * share, this.side * lerp(30, -22, share), 13), going: going.multiplyScalar(0.92), face: Math.atan2(q.x - p.at.x, q.z - p.at.z), fast: 60, grip: 34 }, time, dt);
        this.face(q, dt);
        this.point(vael, this.side * lerp(0.62, -0.62, smoothstep(share, 0, 1)));
        // Its body lives slower than Vael's: this rake of the neck burns from about a second in until three seconds in
        if (since >= 0.5 && since - dt < 0.5) this.dragon.act(this.side > 0 ? 'sweep_left' : 'sweep_right');
        break;
      case 'charge': {
        // Wings folded, straight at them and past
        this.mind.tell(acts ? 'evade' : 'stalk', dt);
        if (!acts) {
          p.update({ at: spot(120, this.side * 26, 34), going, face: Math.atan2(q.x - p.at.x, q.z - p.at.z), fast: 60, grip: 40 }, time, dt);
          this.face(q, dt);
          this.rush.set(q.x + going.x * 1.1 - p.at.x, q.y + going.y * 0.6 - p.at.y, q.z + going.z * 1.1 - p.at.z).normalize().multiplyScalar(66);
          if (since - dt <= 0) this.dragon.act('bellow');
        } else {
          if (since - dt <= warns) this.news.push({ kind: 'charge', at: p.at });
          p.update({ at: v.copy(p.at).addScaledVector(this.rush, 0.5), going: this.rush, fast: 66, grip: 70 }, time, dt);
          flames.wake(p.at, w.copy(this.rush).multiplyScalar(0.3), 3);
        }
        break;
      }
      case 'gale': {
        // Upright on the air: every beat of the wings is a wall of wind
        this.mind.tell(acts ? 'peel' : 'stalk', dt);
        p.update({ at: spot(66, this.side * 12, 10), going: going.multiplyScalar(0.96), face: Math.atan2(q.x - p.at.x, q.z - p.at.z), fast: 58, grip: 34 }, time, dt);
        this.face(q, dt);
        if (since - dt <= 0) this.dragon.act('slam');
        const n = Math.floor((since - warns) / 0.8), old = Math.floor((since - dt - warns) / 0.8);
        if (acts && n !== old) this.news.push({ kind: 'gale', at: p.at });
        break;
      }
      case 'reel':
        this.mind.tell('reel', dt);
        p.update({ at: v.copy(p.at).add(w.set(Math.sin(since * 5) * 8, -16 + since * 9, Math.cos(since * 4) * 8)), going: going.multiplyScalar(0.7), fast: 34, grip: 16 }, time, dt);
        break;
      default:
        // Out of breath: it wallows along ahead with its glowing side turned
        this.mind.tell('cross', dt);
        p.update({ at: spot(62, this.side * -24 + Math.sin(since * 1.1) * 10, 4 + Math.sin(since * 1.7) * 5), going, fast: Math.max(speed, 40) + 60 * late, grip: 16 + 30 * late }, time, dt);
    }
    if (since < warns + lasts) return;
    this.begin(this.move === 'spent' || this.move === 'reel' ? 'prowl' : 'spent');
    this.rest = 2.2 + Math.random() * 2;
  }

  /** On the run: always just ahead. */
  private run(vael: FlightState, away: number, time: number, dt: number): void {
    const course = this.course!, { path, long } = course, { puppet: p } = this;
    const here = ((course.at / long) % 1 + 1) % 1, tangent = path.getTangentAt(here, w);
    const front = (p.at.x - vael.position.x) * tangent.x + (p.at.y - vael.position.y) * tangent.y + (p.at.z - vael.position.z) * tangent.z;
    this.gap = front > 0 ? away : -away;
    const pace = this.spent ? 25 : clamp(vael.airspeed + (74 - this.gap) * 0.5, 27, 74);
    const was = here;
    course.at += pace * dt;
    const now = ((course.at / long) % 1 + 1) % 1;
    p.update({ at: path.getPointAt(now, v), going: tangent.clone().multiplyScalar(pace), fast: 110, grip: 95 }, time, dt);
    for (const t of course.tires) if (this.move === 'run' && (was <= t && now > t)) {
      this.begin('spent');
      this.news.push({ kind: 'ram', at: p.at });
      this.dragon.hit(aim.set(Math.random() - 0.5, 0.3, -1).normalize(), 0.8);
    }
    if (this.move === 'spent' || this.move === 'reel') {
      this.mind.tell('cross', dt);
      if (this.since > MOVES.spent.lasts) this.begin('run');
      return;
    }
    if (this.move === 'lash') {
      this.mind.tell('stalk', dt);
      const { warns, lasts } = MOVES.lash;
      if (this.since > warns && this.since - dt <= warns) this.news.push({ kind: 'lash', at: this.tail() });
      if (this.since > warns + lasts) { this.begin('run'); this.rest = 4; }
      return;
    }
    this.mind.tell('evade', dt);
    this.rest -= dt;
    if (this.gap > 0 && this.gap < 52 && this.rest < 0) {
      this.begin('lash');
      this.news.push({ kind: 'roar', at: p.at });
    }
  }

  tail(): THREE.Vector3 {
    return this.dragon.socket('tail_07')!.getWorldPosition(new THREE.Vector3());
  }

  /** Turn the body towards someone, faster than its flight would. */
  private face(q: Vec3, dt: number): void {
    const { attitude: a, at } = this.puppet, wish = Math.atan2(q.x - at.x, q.z - at.z), off = Math.atan2(Math.sin(wish - a.heading), Math.cos(wish - a.heading));
    a.heading += clamp(off * 3, -1.6, 1.6) * dt;
  }

  /** Aim the throat at Vael, or so many radians beside them. */
  private point(vael: FlightState, beside: number): void {
    const { mouth } = this.who;
    aim.set(vael.position.x + (vael.air.x + vael.wind.x) * 0.3 - mouth.x, vael.position.y + (vael.air.y + vael.wind.y) * 0.3 - mouth.y, vael.position.z + (vael.air.z + vael.wind.z) * 0.3 - mouth.z).normalize();
    const c = Math.cos(beside), s = Math.sin(beside);
    Object.assign(this.who.aim, { x: aim.x * c + aim.z * s, y: aim.y, z: aim.z * c - aim.x * s });
  }

  /** The numbers that the rules of the fight read. */
  private follow(): void {
    const { state: s, puppet: { at, going, attitude } } = this;
    Object.assign(s.position, { x: at.x, y: at.y, z: at.z });
    Object.assign(s.air, { x: going.x, y: going.y, z: going.z });
    s.heading = attitude.heading; s.pitch = attitude.pitch; s.bank = attitude.bank;
    s.airspeed = going.length();
    this.dragon.object.updateMatrixWorld(true);
    this.dragon.socket('socket_breath_origin')?.getWorldPosition(v);
    Object.assign(this.who.mouth, { x: v.x, y: v.y, z: v.z });
  }

  /** Fire under the skin: it flares before a blow and while it is spent, and dies with the rage. */
  private stoke(dt: number): void {
    const { move, dragon, calm } = this, rage = 1 - calm;
    const goal = (move === 'plume' ? 1 : move === 'charge' || move === 'gale' ? 0.8 : this.spent ? 0.62 : 0.42) * rage + 0.03 * calm;
    this.heat += (goal - this.heat) * (1 - Math.exp(-dt * 3));
    dragon.hearth.heat = this.heat;
    dragon.mood.calm = calm;
    dragon.mood.tired += ((this.spent ? 1 : 0) * rage - dragon.mood.tired) * (1 - Math.exp(-dt * 2));
    dragon.gaze.anger = rage * (this.spent ? 0.35 : 0.9);
    dragon.gaze.droop = Math.max(0.3 * dragon.mood.tired, 0.42 * calm);
  }

  /** A blow has landed: the body answers. */
  shaken(push: Vec3, strength: number): void {
    const { attitude: a, going } = this.puppet;
    going.addScaledVector(v.set(push.x, push.y, push.z), 0.45);
    if (strength < 0.3) return;
    const c = Math.cos(a.heading), s = Math.sin(a.heading);
    this.dragon.hit(v.set(push.x * c - push.z * s, push.y, push.x * s + push.z * c).normalize(), strength * 0.7);
  }

  /** Join a fight. */
  enter(fight: Fight, vigour = 1): void {
    this.who.vigour = vigour;
    fight.add(this.who);
  }
}

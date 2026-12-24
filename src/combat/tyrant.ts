import * as THREE from 'three/webgpu';
import { Dragon } from '../dragon/dragon';
import { lengthOf } from '../dragon/acts';
import { DOWN, FLAME, LASH } from '../dragon/ignis';
import { Puppet, type Cue } from '../dragon/puppet';
import { idlePilot, startFlight, wrap, type FlightState, type Pilot, type Vec3 } from '../physics/flightModel';
import type { Fight, Fighter } from './fight';
import { fighter, RULES } from './fight';
import type { Flames } from './flames';
import { Mind, type Plan } from './mind';

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const v = new THREE.Vector3(), w = new THREE.Vector3(), aim = new THREE.Vector3(), to = new THREE.Vector3();
/** What Ignis-Maw does, and for how long. It never does two of the same after each other. */
type Move = 'prowl' | 'plume' | 'charge' | 'gale' | 'spent' | 'reel' | 'run' | 'lash' | 'spit' | 'act';
/** So many times slower than Vael's is its body. What it does to others happens when its body does it, so these times come from its acts. */
const WEIGHT = 1.75;
/** Seconds that it glares at the player before it draws its neck back: long enough to turn right round. */
const GLARE = 0.85;
/** From one stroke of the wings to the next. */
const STROKES = lengthOf('slam') * WEIGHT * 0.94;
const MOVES: Record<Exclude<Move, 'prowl' | 'run' | 'act'>, { warns: number; lasts: number }> = {
  plume: { warns: GLARE + FLAME[0] * WEIGHT, lasts: (FLAME[1] - FLAME[0]) * WEIGHT }, charge: { warns: 1.5, lasts: 2.6 }, gale: { warns: DOWN * WEIGHT, lasts: 0.7 },
  spit: { warns: 1.8, lasts: 1.5 }, // long enough to wheel right round first
  spent: { warns: 0, lasts: 4 }, reel: { warns: 0, lasts: 3 }, lash: { warns: LASH * WEIGHT, lasts: 0.7 },
};
/** Blows hurt it this many times less while it fights, and while it is spent or reels. The way to wear it down is to live through its blows and strike when they are over. */
const HIDE = { fights: 58, open: 21 };
/** How far a blow must be wound up before it can be broken off: nobody earns that before there is a warning to see. */
const SHOWN = 0.4;
/** Metres ahead that it keeps on the run, and when it lets its pursuer come close to its tail. How long it waits for that, in seconds. */
const LEAD = { far: 74, near: 36, waits: 9 };
/** Fireballs it spits at its pursuer, and the seconds between them. */
const BALLS = { many: 3, every: 0.5 };
/** Below this strength it no longer holds back in the open: two strokes of the wings instead of one, and less rest. */
const ANGRY = 0.83;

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
export interface TyrantNews { kind: 'roar' | 'plume' | 'charge' | 'gale' | 'lash' | 'spit' | 'ram' | 'reel'; at: THREE.Vector3 }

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
  private readonly hand: Move[] = [];
  private turn = 0;
  private side = 1;
  private rest = 3;
  /** On the run: above 0 while it lets its pursuer come near, to strike with its tail. */
  private lure = 0;
  /** It has passed a place where it tires, and will as soon as its move is over. */
  private tires = false;
  private fight?: Fight | undefined;
  private guarded = 0;
  private readonly rush = new THREE.Vector3();
  /** Strokes of the wings in this gale. */
  private strokes = 1;
  private readonly head = new THREE.Vector3(0, 0, 1);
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
    this.who = Object.assign(fighter(this.state, this.mind), { bulk: 2.4, tough: HIDE.fights, stout: true, plume: { reach: 92, wide: 0.24, hurts: 0.85 } });
  }

  get spent(): boolean {
    return this.move === 'spent' || this.move === 'reel';
  }

  /** The part of the battle: 1 in the open, 2 through the arches, 3 over the sea. Told by the strength that it is left with. */
  get part(): 1 | 2 | 3 {
    const { least = 1 } = this.who;
    return least > 0.5 ? 1 : least > 0.2 ? 2 : 3;
  }

  /** 0..1 how near the blow is that it is winding up for, 1 while it falls. For whoever wants to frame, sound or show the warning. */
  get threat(): number {
    if (this.move !== 'plume' && this.move !== 'charge' && this.move !== 'gale' && this.move !== 'lash' && this.move !== 'spit') return 0;
    return clamp(this.since / MOVES[this.move].warns, 0, 1);
  }

  /**
   * Where a camera does best to look, between the part that strikes and the body, and how much that matters now, 0..1.
   * A hint only. The mouth before fire, the tail before a lash, the whole of it before a gale or a charge.
   */
  regard(out: THREE.Vector3): number {
    const { move, who: { mouth }, puppet: { at } } = this;
    out.copy(at);
    if (move === 'plume' || move === 'spit' || this.spent) out.lerp(v.set(mouth.x, mouth.y, mouth.z), 0.7);
    else if (move === 'lash') out.lerp(this.tail(), 0.6);
    return this.spent ? 0.35 : this.threat;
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
    this.tires = false;
    this.lure = 0;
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
    this.who.tough = this.spent ? HIDE.open : HIDE.fights;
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
      // Only a blow that it is winding up for can be broken off by a hit
      if (this.guarded <= 0 && this.threat > SHOWN && this.threat < 1) {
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

  /** In the open: round the player, and at them. It keeps above them where it matters: the camera looks over Vael's back, and lower down Vael would hide it. */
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
      p.update({ at: spot(64 + 10 * Math.cos(this.turn * 1.3), sway * 50, 14 + 12 * Math.sin(this.turn * 0.8)), going, fast: 62 + 48 * late, grip: 26 + 24 * late }, time, dt);
      this.mind.tell('stalk', dt);
      // It never strikes from behind: on the way to its place in front it would fly right through the player
      if (this.rest < 0 && away < 190 && (p.at.x - q.x) * fx + (p.at.z - q.z) * fz > 25) {
        this.before = this.draw();
        this.side = sway > 0 ? 1 : -1;
        this.begin(this.before);
        this.strokes = this.who.vigour < ANGRY ? 2 : 1;
        this.news.push({ kind: 'roar', at: p.at });
      }
      return;
    }
    const { warns, lasts } = MOVES[this.move as 'plume'], share = clamp((since - warns) / lasts, 0, 1), acts = since > warns;
    switch (this.move) {
      case 'plume':
        // It rears up in the player's way, turns its throat on them and sweeps a fan of fire from one side to the other
        this.mind.tell(acts ? 'breathe' : 'warn', dt);
        p.update({ at: spot(52 - 10 * share, this.side * lerp(24, -18, share), 18), going: going.multiplyScalar(0.92), face: Math.atan2(q.x - p.at.x, q.z - p.at.z), firm: true, fast: 60, grip: 34 }, time, dt);
        this.point(vael);
        if (since >= GLARE && since - dt < GLARE) this.dragon.act(this.side > 0 ? 'sweep_left' : 'sweep_right');
        break;
      case 'charge': {
        // Wings folded, straight at them and past
        this.mind.tell(acts ? 'evade' : 'stalk', dt);
        if (!acts) {
          p.update({ at: spot(120, this.side * 26, 34), going, face: Math.atan2(q.x - p.at.x, q.z - p.at.z), firm: true, fast: 60, grip: 40 }, time, dt);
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
        // Upright on the air: both wings go up, hang there, and every time they come down a wall of wind follows
        this.mind.tell(acts ? 'peel' : 'stalk', dt);
        p.update({ at: spot(48, this.side * 10, 17), going: going.multiplyScalar(0.96), face: Math.atan2(q.x - p.at.x, q.z - p.at.z), firm: true, fast: 58, grip: 34 }, time, dt);
        this.beat(dt);
        break;
      }
      case 'reel':
        this.mind.tell('reel', dt);
        p.update({ at: v.copy(p.at).add(w.set(Math.sin(since * 5) * 8, -16 + since * 9, Math.cos(since * 4) * 8)), going: going.multiplyScalar(0.7), fast: 34, grip: 16 }, time, dt);
        break;
      default:
        // Out of breath: it sinks, all but hangs there on slack wings, and its glowing flank lies open
        this.mind.tell('cross', dt);
        p.update({ at: spot(44, this.side * -14 + Math.sin(since * 1.1) * 6, 16 - 11 * smoothstep(since, 0, 1.6) + Math.sin(since * 1.7) * 3), going, face: Math.atan2(q.x - p.at.x, q.z - p.at.z) + this.side * 1.25, firm: true, fast: Math.max(speed, 40) + 60 * late, grip: 16 + 30 * late }, time, dt);
    }
    if (since < warns + lasts + (this.move === 'gale' ? (this.strokes - 1) * STROKES : 0)) return;
    this.begin(this.spent ? 'prowl' : 'spent');
    this.rest = (this.who.vigour < ANGRY ? 1.2 : 2.2) + Math.random() * 2;
  }

  /** The next blow. All three come before any comes again, and never the same twice running. */
  private draw(): Move {
    if (!this.hand.length) this.hand.push('plume', 'charge', 'gale');
    const able = this.hand.filter((m) => m !== this.before), next = able[Math.floor(Math.random() * able.length)]!;
    this.hand.splice(this.hand.indexOf(next), 1);
    return next;
  }

  /** The strokes of a gale, begun with the move and felt each time the wings are down. */
  private beat(dt: number): void {
    const { since, strokes } = this, { warns } = MOVES.gale;
    for (let k = 0; k < strokes; k++) {
      const starts = k * STROKES;
      if (since >= starts && since - dt < starts + (k ? 0 : 1e-6)) this.dragon.act('slam');
      if (since >= starts + warns && since - dt < starts + warns) this.news.push({ kind: 'gale', at: this.puppet.at });
    }
  }

  /** On the run: always just ahead. */
  private run(vael: FlightState, away: number, time: number, dt: number): void {
    const course = this.course!, { path, long } = course, { puppet: p } = this;
    const here = ((course.at / long) % 1 + 1) % 1, tangent = path.getTangentAt(here, w);
    const front = (p.at.x - vael.position.x) * tangent.x + (p.at.y - vael.position.y) * tangent.y + (p.at.z - vael.position.z) * tangent.z;
    this.gap = front > 0 ? away : -away;
    const pace = this.spent ? 25 : this.move === 'gale' ? clamp(vael.airspeed * 0.85, 24, 60) : clamp(vael.airspeed + ((this.lure > 0 ? LEAD.near : LEAD.far) - this.gap) * 0.5, 27, 74);
    const was = here;
    course.at += pace * dt;
    const now = ((course.at / long) % 1 + 1) % 1;
    // To spit it rises a little, or Vael would hide it from the player
    const lift = this.move === 'spit' ? 13 * smoothstep(this.since, 0, 1.2) : 0;
    p.update({ at: path.getPointAt(now, v).setY(v.y + lift), going: tangent.clone().multiplyScalar(pace), fast: 110, grip: 95, ...(this.move === 'spit' && { face: Math.atan2(vael.position.x - p.at.x, vael.position.z - p.at.z), firm: true }) }, time, dt);
    if (course.tires.some((t) => was <= t && now > t)) this.tires = true;
    if (this.tires && this.move === 'run') {
      this.tires = false;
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
    if (this.move === 'gale') {
      // Over the sea it can also throw its wings open and stop dead in the player's way
      this.mind.tell('stalk', dt);
      this.beat(dt);
      if (this.since > MOVES.gale.warns + MOVES.gale.lasts) { this.begin('run'); this.rest = 3; this.lure = LEAD.waits; }
      return;
    }
    if (this.move === 'spit') {
      // It wheels round, flies on backwards, and spits at whoever is after it
      const { since } = this, { warns, lasts } = MOVES.spit;
      this.mind.tell(since > warns ? 'stalk' : 'warn', dt);
      this.point(vael);
      for (let k = 0; k < BALLS.many; k++) {
        const starts = warns + k * BALLS.every;
        if (since > starts && since - dt <= starts) this.spit(vael);
      }
      if (since > warns + lasts) { this.begin('run'); this.rest = 3; this.lure = LEAD.waits; }
      return;
    }
    this.mind.tell('evade', dt);
    this.rest -= dt;
    this.lure -= dt;
    // Only on whoever is behind it and has it before their eyes: nobody can answer a blow that comes from outside the picture
    const { position: q, heading } = vael, seen = ((p.at.x - q.x) * Math.sin(heading) + (p.at.z - q.z) * Math.cos(heading)) / away > 0.6;
    if (this.gap <= 0 || this.rest >= 0 || !seen || front < away * 0.4) return;
    if (this.gap < 50) {
      this.begin('lash');
      this.lure = 0;
      this.side = -this.side;
      this.dragon.act(this.side > 0 ? 'lash_left' : 'lash_right');
      this.news.push({ kind: 'roar', at: p.at });
    } else if (this.lure <= 0 && this.part === 2 && this.gap < 110) {
      this.begin('spit');
      this.news.push({ kind: 'roar', at: p.at });
    } else if (this.lure <= 0 && this.part === 3 && this.gap < 110) {
      this.begin('gale');
      this.strokes = 1;
      this.news.push({ kind: 'roar', at: p.at });
    }
  }

  /** One fireball at where Vael will be. The rules of the fight take it from there: it burns, and a roll throws it back. */
  private spit(vael: FlightState): void {
    const { who: { mouth }, puppet: { going } } = this, { speed } = RULES.bolt;
    const far = Math.hypot(vael.position.x - mouth.x, vael.position.y - mouth.y, vael.position.z - mouth.z), t = far / speed;
    aim.set(vael.position.x + (vael.air.x + vael.wind.x - going.x) * t - mouth.x, vael.position.y + (vael.air.y + vael.wind.y - going.y) * t - mouth.y, vael.position.z + (vael.air.z + vael.wind.z - going.z) * t - mouth.z).normalize();
    this.dragon.act('ember');
    this.fight?.bolts.push({ at: { ...mouth }, going: { x: going.x + aim.x * speed, y: going.y + aim.y * speed, z: going.z + aim.z * speed }, by: this.who, age: 0 });
    this.news.push({ kind: 'spit', at: this.puppet.at });
  }

  tail(): THREE.Vector3 {
    return this.dragon.socket('tail_07')!.getWorldPosition(new THREE.Vector3());
  }

  /** Its fire goes where its throat points, from one side to the other as the neck swings. Only up and down does it follow Vael, as far as a neck can. */
  private point(vael: FlightState): void {
    const { mouth } = this.who, { heading } = this.puppet.attitude, n = this.dragon.ahead('head', this.head);
    aim.set(vael.position.x + (vael.air.x + vael.wind.x) * 0.3 - mouth.x, vael.position.y + (vael.air.y + vael.wind.y) * 0.3 - mouth.y, vael.position.z + (vael.air.z + vael.wind.z) * 0.3 - mouth.z);
    const rise = clamp(Math.atan2(aim.y, Math.hypot(aim.x, aim.z)), -0.75, 0.6);
    // The head swings about the body. Whoever is a little beside the nose is still in the middle of the fan
    const swing = wrap(Math.atan2(n.x, n.z) - heading), to = heading + clamp(wrap(Math.atan2(aim.x, aim.z) - heading), -0.35, 0.35) + swing;
    Object.assign(this.who.aim, { x: Math.sin(to) * Math.cos(rise), y: Math.sin(rise), z: Math.cos(to) * Math.cos(rise) });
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
    const goal = (move === 'plume' || move === 'spit' ? 1 : move === 'charge' || move === 'gale' ? 0.8 : this.spent ? 0.6 + 0.2 * Math.sin(this.since * 7) : 0.42) * rage + 0.03 * calm;
    this.heat += (goal - this.heat) * (1 - Math.exp(-dt * (this.spent ? 8 : 3))); // spent, the fire comes and goes with its panting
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
    this.fight = fight;
    fight.add(this.who);
  }
}

import type { FlightState, Vec3 } from '../physics/flightModel';
import type { Brain } from './mind';

/** Fire that has left a mouth and flies on. */
export interface Bolt { at: Vec3; going: Vec3; by: Fighter; age: number }

export interface Fighter {
  readonly state: FlightState;
  /** Where its fire comes from, and the way it blows. */
  readonly mouth: Vec3;
  readonly aim: Vec3;
  /** 1 fresh, 0 beaten. Nobody dies here: a beaten rival flees, and a beaten Vael drops out of the fight for a moment. */
  vigour: number;
  /** Fire left, 0..1. */
  breath: number;
  /** It is blowing an arc of flame right now. */
  blowing: boolean;
  /** Seconds since it was last hurt. */
  unhurt: number;
  /** Times it was touched in a friendly bout. */
  touched?: number;
  /** Blows hurt it this many times less. */
  tough?: number;
  /** Its fire hurts this many times as much. */
  bite?: number;
  /** Rivals only. */
  mind?: Brain;
}
export const fighter = (state: FlightState, mind?: Brain): Fighter => ({
  state, mouth: { ...state.position }, aim: { x: 0, y: 0, z: 1 }, vigour: 1, breath: 1, blowing: false, unhurt: 99, ...(mind && { mind }),
});

/** Things to see and hear. push: which way, in m/s. */
export interface Happening { kind: 'bolt' | 'hit' | 'bump' | 'spent' | 'scorch' | 'parry' | 'boom' | 'warn' | 'beaten' | 'downed' | 'cleared'; at: Vec3; who?: Fighter; push?: Vec3; strength?: number }
/** The world as fire meets it. */
export interface Ground { open(from: Vec3, to: Vec3): number; sea(x: number, z: number): number }

export const RULES = {
  bolt: { speed: 92, life: 1.9, costs: 0.13, waits: 0.24, hurts: 0.17, hurtsVael: 0.16, reach: 6, turns: 1.5 },
  arc: { after: 0.3, reach: 54, wide: 0.17, costs: 0.4, hurts: 0.62, hurtsVael: 0.75 },
  /** How far off the nose breath can be thrown, in radians, and how far away it is still aimed for the player. */
  aim: { off: 0.62, reach: 230 },
  refill: 0.24,
  dive: { speed: 47, load: 1.9, reach: 34, hurts: 0.45, push: 24, waits: 3 },
  parry: { reach: 15, push: 16 },
  /** Vael heals this much per second after some peace. */
  heal: 0.03, peace: 5,
  /** Closer than this two dragons knock each other aside. */
  body: { near: 8.5, push: 11, hurts: 0.05, waits: 1 },
  downed: 2.6, back: 0.65, mercy: 7,
};

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const size = (v: Vec3) => Math.hypot(v.x, v.y, v.z);
const along = (a: Vec3, d: Vec3, k: number): Vec3 => ({ x: a.x + d.x * k, y: a.y + d.y * k, z: a.z + d.z * k });
const unit = (v: Vec3): Vec3 => { const l = Math.max(size(v), 1e-4); return { x: v.x / l, y: v.y / l, z: v.z / l }; };
const velocity = (s: FlightState): Vec3 => ({ x: s.air.x + s.wind.x, y: s.air.y + s.wind.y, z: s.air.z + s.wind.z });
/** Which way a dragon's nose points. */
export const nose = (s: FlightState): Vec3 => ({ x: Math.sin(s.heading) * Math.cos(s.pitch), y: Math.sin(s.pitch), z: Math.cos(s.heading) * Math.cos(s.pitch) });

/** The rules of a fight in the air. Knows nothing of pictures or sounds: it says what happened, and others show it. */
export class Fight {
  readonly rivals: Fighter[] = [];
  readonly bolts: Bolt[] = [];
  /** What happened since the last update. */
  readonly news: Happening[] = [];
  /** Seconds that Vael still tumbles, beaten. */
  down = 0;
  /** The rival that Vael's breath is aimed at. */
  target?: Fighter | undefined;
  /** Keep to the chosen target instead of whichever is ahead. */
  locked = false;
  private held = 0;
  private wait = 0;
  private boomed = 0;
  private bumped = 0;
  private dived = 99;
  private mercy = 0;
  private pause = 1.5;
  private attacker?: Fighter | undefined;
  private fought = false;

  /** A bout between friends: hits are counted, and nobody is worn down. */
  friendly = false;
  /** Fire that Vael threw back. */
  parries = 0;

  constructor(readonly vael: Fighter, private readonly ground: Ground) {}

  add(rival: Fighter): void {
    this.rivals.push(rival);
    this.fought = true;
  }

  /** Whether this rival may attack now: one at a time, and none while Vael is down. */
  mayAttack(rival: Fighter): boolean {
    return this.attacker === rival && this.mercy <= 0;
  }

  /** fire: the player holds the key. */
  update(fire: boolean, dt: number): void {
    const { vael, news } = this;
    news.length = 0;
    for (const f of [vael, ...this.rivals]) f.unhurt += dt;
    this.wait -= dt; this.boomed -= dt; this.mercy -= dt; this.pause -= dt;
    if (this.down > 0) this.down -= dt;
    else if (vael.unhurt > RULES.peace) vael.vigour = Math.min(1, vael.vigour + RULES.heal * dt);
    this.choose();
    this.aim();
    this.breathe(fire && this.down <= 0, dt);
    this.takeTurns();
    for (const r of this.rivals) this.threaten(r, dt);
    if (vael.blowing) for (const r of this.rivals) this.burn(vael, r, dt);
    this.fly(dt);
    this.dive(dt);
    this.touch(dt);
    for (let i = this.rivals.length - 1; i >= 0; i--) {
      const r = this.rivals[i]!;
      // Gone for good once it has fled out of sight
      if (r.mind?.plan === 'flee' && size(sub(r.state.position, vael.state.position)) > 520) this.rivals.splice(i, 1);
    }
    if (this.fought && !this.rivals.some((r) => r.vigour > 0)) {
      this.fought = false;
      news.push({ kind: 'cleared', at: { ...vael.state.position } });
    }
  }

  /** Take the next rival as the target, or let go when it was the last. */
  lock(): void {
    const able = this.rivals.filter((r) => r.vigour > 0 && size(sub(r.state.position, this.vael.state.position)) < 500);
    if (!able.length) { this.locked = false; return; }
    const at = this.locked && this.target ? able.indexOf(this.target) : -1;
    if (at >= 0 && at === able.length - 1) { this.locked = false; return; }
    this.target = at >= 0 ? able[at + 1] : this.target && able.includes(this.target) ? this.target : able[0];
    this.locked = true;
  }

  private choose(): void {
    const { vael } = this, ahead = nose(vael.state);
    if (this.target && (this.target.vigour <= 0 || !this.rivals.includes(this.target))) { this.target = undefined; this.locked = false; }
    if (this.locked) return;
    let best = 0;
    this.target = undefined;
    for (const r of this.rivals) {
      if (r.vigour <= 0) continue;
      const to = sub(r.state.position, vael.state.position), far = size(to), worth = (dot(to, ahead) / Math.max(far, 1) + 0.25) / (1 + far / 160);
      if (far < 420 && worth > best) [best, this.target] = [worth, r];
    }
  }

  /** Breath goes where the nose points, and is drawn to a target that lies near that way. */
  private aim(): void {
    const { vael, target } = this, ahead = nose(vael.state);
    let way = ahead;
    if (target) {
      const to = sub(target.state.position, vael.mouth), far = size(to), lead = Math.min(far / RULES.bolt.speed, 1.5);
      const there = unit(sub(along(to, velocity(target.state), lead), along({ x: 0, y: 0, z: 0 }, velocity(vael.state), lead)));
      if (far < RULES.aim.reach && dot(unit(to), ahead) > Math.cos(RULES.aim.off)) way = there;
    }
    Object.assign(vael.aim, way);
  }

  private breathe(fire: boolean, dt: number): void {
    const { vael } = this, { bolt, arc } = RULES;
    this.held = fire ? this.held + dt : 0;
    const fresh = fire && this.held <= dt * 1.5;
    if (fresh && this.wait <= 0 && vael.breath >= bolt.costs) {
      vael.breath -= bolt.costs;
      this.wait = bolt.waits;
      this.spit(vael);
    }
    vael.blowing = fire && this.held > arc.after && vael.breath > (vael.blowing ? 0 : 0.15);
    if (vael.blowing) vael.breath = Math.max(0, vael.breath - arc.costs * dt);
    else if (this.wait <= -0.3) vael.breath = Math.min(1, vael.breath + RULES.refill * dt);
  }

  private spit(by: Fighter): void {
    const { speed } = RULES.bolt;
    this.bolts.push({ at: { ...by.mouth }, going: along(velocity(by.state), by.aim, speed), by, age: 0 });
    this.news.push({ kind: 'bolt', at: { ...by.mouth }, who: by });
  }

  /** One rival attacks, then another. */
  private takeTurns(): void {
    const busy = this.attacker?.mind?.plan;
    if (this.attacker && (!this.rivals.includes(this.attacker) || busy === 'peel' || busy === 'reel' || busy === 'flee' || busy === 'roam')) {
      this.attacker = undefined;
      this.pause = this.rivals.length > 1 ? 1.1 : 2;
    }
    if (this.attacker || this.pause > 0) return;
    let near = Infinity;
    for (const r of this.rivals) {
      const far = size(sub(r.state.position, this.vael.state.position));
      if (r.mind?.plan === 'stalk' && far < near) [near, this.attacker] = [far, r];
    }
  }

  private threaten(r: Fighter, dt: number): void {
    const { mind } = r, { vael } = this;
    if (!mind) return;
    const to = sub(vael.state.position, r.mouth), far = size(to), ahead = nose(r.state);
    // Its head follows Vael as far as its neck can turn
    const way = mind.prey ? unit(sub(mind.prey, r.mouth)) : unit(along(to, velocity(vael.state), Math.min(far / 90, 1) * 0.6)), free = dot(way, ahead) > 0.72;
    Object.assign(r.aim, free ? way : ahead);
    if (mind.plan === 'warn' && mind.since === 0) this.news.push({ kind: 'warn', at: { ...r.mouth }, who: r });
    const was = r.blowing;
    r.blowing = (mind.plan === 'breathe' && far < 70) || !!mind.scorching;
    if (mind.plan === 'breathe' && !r.blowing && !was) {
      // Too far for an arc: three bolts instead
      const n = Math.floor(mind.since / 0.36), before = Math.floor((mind.since - dt) / 0.36);
      if (n !== before && n <= 2) this.spit(r);
    }
    if (r.blowing) this.burn(r, vael, dt);
  }

  /** An arc of flame reaches for someone. */
  private burn(from: Fighter, to: Fighter, dt: number): void {
    const { arc } = RULES, way = sub(to.state.position, from.mouth), far = size(way);
    if (far > arc.reach || to.vigour <= 0) return;
    if (dot(way, from.aim) / Math.max(far, 0.1) < Math.cos(arc.wide + 4 / Math.max(far, 6))) return;
    if (this.ground.open(from.mouth, to.state.position) < 1) return;
    if (to === this.vael && to.state.spinSide !== 0) return this.parry(from);
    this.hurt(to, (from.bite ?? 1) * (to === this.vael ? arc.hurtsVael : arc.hurts) * (1 - (0.5 * far) / arc.reach) * dt, along({ x: 0, y: 0, z: 0 }, from.aim, 9 * dt), 0, 'scorch');
  }

  /** Vael's wings throw the fire back, and the attacker with it. */
  private parry(from: Fighter): void {
    if (from.mind?.plan === 'reel') return;
    from.mind?.become('reel');
    from.blowing = false;
    this.hurt(from, 0.18, along({ x: 0, y: 4, z: 0 }, unit(sub(from.state.position, this.vael.state.position)), RULES.parry.push), 0.7, 'hit');
    this.parries++;
    this.news.push({ kind: 'parry', at: { ...this.vael.state.position }, who: this.vael });
  }

  private hurt(who: Fighter, much: number, push: Vec3, strength: number, kind: 'hit' | 'scorch'): void {
    if (who.vigour <= 0 || (who === this.vael && this.down > 0)) return;
    if (this.friendly) {
      // One touch at a time, however long the flame licks
      if (who.unhurt < 2.2) return;
      who.unhurt = 0;
      who.touched = (who.touched ?? 0) + 1;
      this.news.push({ kind: 'hit', at: { ...who.state.position }, who, push, strength: Math.max(strength, 0.35) });
      return;
    }
    who.vigour = Math.max(0, who.vigour - much / (who.tough ?? 1));
    who.unhurt = 0;
    this.news.push({ kind, at: { ...who.state.position }, who, push, strength });
    if (who.vigour > 0) return;
    if (who === this.vael) {
      this.down = RULES.downed;
      this.mercy = RULES.mercy;
      who.vigour = RULES.back;
      who.breath = 1;
      for (const r of this.rivals) if (r.mind?.plan !== 'flee') r.mind?.become('peel');
      this.news.push({ kind: 'downed', at: { ...who.state.position }, who });
    } else {
      who.blowing = false;
      who.mind?.become('flee');
      this.news.push({ kind: 'beaten', at: { ...who.state.position }, who });
    }
  }

  /** Bodies meet. */
  private touch(dt: number): void {
    const { body } = RULES, { vael } = this;
    this.bumped -= dt;
    for (const r of this.rivals) {
      const way = sub(r.state.position, vael.state.position), far = size(way);
      if (far > body.near || this.bumped > 0) continue;
      this.bumped = body.waits;
      const off = far > 0.5 ? unit(way) : { x: 1, y: 0, z: 0 };
      if (r.mind?.plan !== 'flee') r.mind?.become('peel');
      this.news.push({ kind: 'bump', at: along(vael.state.position, way, 0.5) });
      this.hurt(r, body.hurts, along({ x: 0, y: 0, z: 0 }, off, body.push), 0.5, 'hit');
      this.hurt(vael, body.hurts, along({ x: 0, y: 0, z: 0 }, off, -body.push), 0.5, 'hit');
    }
  }

  private fly(dt: number): void {
    const { bolt } = RULES, { vael, bolts, target } = this;
    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i]!;
      b.age += dt;
      const goal = b.by === vael ? target : vael;
      if (goal && b.age < 1.2) {
        // It bends a little towards whoever it is meant for
        const speed = size(b.going), way = unit(b.going), to = unit(sub(goal.state.position, b.at));
        if (dot(way, to) > 0.75) Object.assign(b.going, along({ x: 0, y: 0, z: 0 }, unit(along(way, sub(to, way), Math.min(1, bolt.turns * (b.by === vael ? 1 : 0.45) * dt))), speed));
      }
      const next = along(b.at, b.going, dt);
      const others = b.by === vael ? this.rivals : [vael];
      let done = b.age > bolt.life || next.y < this.ground.sea(next.x, next.z);
      for (const who of others) {
        if (done || who.vigour <= 0) continue;
        const near = distanceToWay(who.state.position, b.at, next);
        if (who === vael && vael.state.spinSide !== 0 && near < bolt.reach + 5) {
          // Back to where it came from
          const { by } = b;
          b.by = vael;
          b.age = 0;
          Object.assign(b.going, along({ x: 0, y: 0, z: 0 }, unit(sub(by.state.position, b.at)), bolt.speed * 1.3));
          this.parries++;
          this.news.push({ kind: 'parry', at: { ...b.at }, who: vael });
          Object.assign(next, b.at);
          break;
        }
        if (near > bolt.reach) continue;
        this.hurt(who, (b.by.bite ?? 1) * (who === vael ? bolt.hurtsVael : bolt.hurts), along({ x: 0, y: 2, z: 0 }, unit(b.going), 8), 0.45, 'hit');
        if (who.vigour > 0 && (who.mind?.plan === 'warn' || who.mind?.plan === 'raze')) who.mind.become('reel'); // a hit in time stops the breath
        done = true;
      }
      if (!done && this.ground.open(b.at, next) < 1) done = true;
      Object.assign(b.at, next);
      if (!done) continue;
      this.news.push({ kind: 'spent', at: { ...b.at } });
      bolts.splice(i, 1);
    }
  }

  /** Pulling out of a fast dive close to a rival throws a wall of air at it. */
  private dive(dt: number): void {
    const { dive } = RULES, { state: s } = this.vael;
    this.dived = s.pitch < -0.45 && s.airspeed > dive.speed ? 0 : this.dived + dt;
    if (this.boomed > 0 || this.dived > 1.1 || s.load < dive.load || s.airspeed < dive.speed * 0.9) return;
    const near = this.rivals.filter((r) => r.vigour > 0 && size(sub(r.state.position, s.position)) < dive.reach);
    if (!near.length) return;
    this.boomed = dive.waits;
    this.news.push({ kind: 'boom', at: { ...s.position }, who: this.vael });
    for (const r of near) {
      r.mind?.become('reel');
      this.hurt(r, dive.hurts, along({ x: 0, y: 0, z: 0 }, unit(sub(r.state.position, s.position)), dive.push), 1, 'hit');
    }
  }
}

function distanceToWay(p: Vec3, a: Vec3, b: Vec3): number {
  const way = sub(b, a), k = Math.min(1, Math.max(0, dot(sub(p, a), way) / Math.max(dot(way, way), 1e-6)));
  return size(sub(p, along(a, way, k)));
}

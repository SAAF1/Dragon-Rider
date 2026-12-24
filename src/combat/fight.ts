import type { FlightState, Vec3 } from '../physics/flightModel';
import type { Brain } from './mind';
import { STORM, StormCharge } from './storm';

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
  /** What pours out is Tempest-Fire, and how far it reaches before rock stops it. */
  tempest: boolean;
  reach: number;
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
  /** Times the size of a drake. */
  bulk?: number;
  /** Breath of its own kind: how far it reaches, how wide it fans out, and how it hurts. Whoever moves it aims it. */
  plume?: { reach: number; wide: number; hurts: number };
  /** Its vigour does not sink below this for now. */
  least?: number;
  /** Fights to the end, whatever becomes of the others. */
  stout?: boolean;
}
export const fighter = (state: FlightState, mind?: Brain): Fighter => ({
  state, mouth: { ...state.position }, aim: { x: 0, y: 0, z: 1 }, vigour: 1, breath: 1, blowing: false, tempest: false, reach: 0, unhurt: 99, ...(mind && { mind }),
});

/** Things to see and hear. push: which way, in m/s. */
export interface Happening { kind: 'bolt' | 'hit' | 'bump' | 'spent' | 'scorch' | 'parry' | 'boom' | 'warn' | 'beaten' | 'downed' | 'cleared' | 'primed' | 'drink' | 'sear' | 'call'; at: Vec3; who?: Fighter; push?: Vec3; strength?: number }
/** The world as fire meets it. */
export interface Ground { open(from: Vec3, to: Vec3): number; sea(x: number, z: number): number }

export const RULES = {
  bolt: { speed: 92, life: 1.9, costs: 0.13, waits: 0.24, hurts: 0.2, hurtsVael: 0.21, reach: 8, turns: 2.1 },
  arc: { after: 0.3, reach: 54, wide: 0.17, costs: 0.4, hurts: 0.62, hurtsVael: 1.3 },
  /** The beam goes through everyone in its way. It strikes at once and then again and again. turns: radians per second that it swings round. */
  tempest: { after: 0.16, reach: 175, wide: 5, hurts: 0.55, strikes: 0.16, every: 0.34, push: 15, turns: 1.9 },
  /** How far off the nose breath can be thrown, in radians, and how far away it is still aimed for the player. */
  aim: { off: 0.62, reach: 230 },
  refill: 0.24,
  dive: { speed: 47, load: 1.9, reach: 34, hurts: 0.45, push: 24, waits: 3 },
  parry: { reach: 15, push: 16 },
  /** Vael heals this much per second after some peace. */
  heal: 0.025, peace: 6,
  /** Closer than this two dragons knock each other aside. */
  body: { near: 9.5, push: 11, hurts: 0.05, waits: 1 },
  /** Hits on a back that is turned count so many times. */
  open: 1.6,
  /** Below this a drake loses heart, and sooner for every one of the pack that has fled before. */
  heart: { least: 0.08, each: 0.16 },
  downed: 2.6, back: 0.65, mercy: 7,
};

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const size = (v: Vec3) => Math.hypot(v.x, v.y, v.z);
const along = (a: Vec3, d: Vec3, k: number): Vec3 => ({ x: a.x + d.x * k, y: a.y + d.y * k, z: a.z + d.z * k });
const unit = (v: Vec3): Vec3 => { const l = Math.max(size(v), 1e-4); return { x: v.x / l, y: v.y / l, z: v.z / l }; };
const velocity = (s: FlightState): Vec3 => ({ x: s.air.x + s.wind.x, y: s.air.y + s.wind.y, z: s.air.z + s.wind.z });
/** Cosine of how far a dragon can turn its head from the way it flies. */
const NECK = -0.62;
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
  /** Something that stands still and wants burning, such as ice. Breath is drawn to it when no rival is ahead. */
  mark?: Vec3 | undefined;
  readonly storm = new StormCharge();
  /** When the beam last struck each rival. */
  private readonly seared = new Map<Fighter, number>();
  private held = 0;
  private wait = 0;
  private boomed = 0;
  private bumped = 0;
  private dived = 99;
  private mercy = 0;
  private pause = 1.5;
  private attacker?: Fighter | undefined;
  /** Seconds that it has had its turn without a roar. */
  private dallied = 0;
  private fought = false;
  private fled = 0;
  /** An answer to the last call, on its way. */
  private answer?: { by: Fighter; in: number } | undefined;
  private age = 0;

  /** A bout between friends: hits are counted, and nobody is worn down. */
  friendly = false;
  /** Fire that Vael threw back. */
  parries = 0;

  constructor(readonly vael: Fighter, private readonly ground: Ground) {}

  add(rival: Fighter): void {
    this.rivals.push(rival);
    if (!this.fought) this.fled = 0;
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
    this.age += dt;
    for (const f of [vael, ...this.rivals]) f.unhurt += dt;
    this.wait -= dt; this.boomed -= dt; this.mercy -= dt; this.pause -= dt;
    if (this.down > 0) this.down -= dt;
    else if (vael.unhurt > RULES.peace) vael.vigour = Math.min(1, vael.vigour + RULES.heal * dt);
    this.weather(dt);
    this.choose();
    this.aim(dt);
    this.breathe(fire && this.down <= 0, dt);
    this.takeTurns(dt);
    if (this.answer && (this.answer.in -= dt) < 0) {
      if (this.answer.in + dt >= 0) this.news.push({ kind: 'call', at: { ...this.answer.by.state.position }, who: this.answer.by });
      if (this.answer.in < -2) this.answer = undefined;
    }
    for (const r of this.rivals) this.threaten(r, dt);
    if (vael.blowing) for (const r of this.rivals) vael.tempest ? this.sear(r, dt) : this.burn(vael, r, dt);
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

  /** What the storm does for Vael. Whoever plays the fight feeds the storm its sky before this. */
  private weather(dt: number): void {
    const { storm, vael, news } = this, { heal, breath } = STORM;
    if (storm.drinking && this.down <= 0) {
      vael.vigour = Math.min(1, vael.vigour + heal * storm.here * dt);
      vael.breath = Math.min(1, vael.breath + breath * storm.here * dt);
    }
    if (storm.struck) news.push({ kind: 'drink', at: { ...vael.state.position }, who: vael });
    if (storm.primed) news.push({ kind: 'primed', at: { ...vael.state.position }, who: vael });
  }

  /** Vael's fire on something that stands still, such as storm-ice or a brazier: how much of it arrives within `room` metres of a point in this step. A second of flame is worth about 1. */
  heat(at: Vec3, room: number, dt: number): number {
    const { vael, news } = this;
    let sum = 0;
    for (const n of news) if (n.kind === 'spent' && n.who === vael && size(sub(n.at, at)) < room + 10) sum += 0.5;
    if (!vael.blowing) return sum;
    const way = sub(at, vael.mouth), far = size(way), straight = dot(way, vael.aim), aside = Math.sqrt(Math.max(far * far - straight * straight, 0));
    if (straight < 0 || straight - room > (vael.tempest ? vael.reach + 4 : RULES.arc.reach) || aside > room + (vael.tempest ? 3 : straight * RULES.arc.wide)) return sum;
    return sum + dt * (vael.tempest ? 2.6 : 1);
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
  private aim(dt: number): void {
    const { vael, target } = this, ahead = nose(vael.state);
    let way = ahead;
    if (target) {
      const to = sub(target.state.position, vael.mouth), far = size(to), lead = Math.min(far / RULES.bolt.speed, 1.5);
      const there = unit(sub(along(to, velocity(target.state), lead), along({ x: 0, y: 0, z: 0 }, velocity(vael.state), lead)));
      if (far < RULES.aim.reach && dot(unit(to), ahead) > Math.cos(RULES.aim.off)) way = there;
    } else if (this.mark) {
      const to = sub(this.mark, vael.mouth);
      if (size(to) < RULES.aim.reach && dot(unit(to), ahead) > Math.cos(RULES.aim.off)) way = unit(to);
    }
    if (!vael.blowing || !vael.tempest) return void Object.assign(vael.aim, way);
    // A beam sweeps through the air, it does not jump
    const apart = Math.acos(Math.min(1, Math.max(-1, dot(way, vael.aim)))), share = apart < 1e-3 ? 1 : Math.min(1, (RULES.tempest.turns * dt) / apart + 1 - Math.exp(-5 * dt));
    Object.assign(vael.aim, unit(along(vael.aim, sub(way, vael.aim), share)));
  }

  private breathe(fire: boolean, dt: number): void {
    const { vael } = this, { bolt, arc, tempest } = RULES;
    this.held = fire ? this.held + dt : 0;
    // With the storm in its veins Vael breathes lightning instead, for as long as the charge lasts
    const pours = fire && this.held > tempest.after && this.storm.spend(dt, vael.tempest);
    if (pours) {
      const end = along(vael.mouth, vael.aim, tempest.reach);
      vael.reach = Math.max(3, this.ground.open(vael.mouth, end) * tempest.reach);
      vael.tempest = vael.blowing = true;
      return;
    }
    if (vael.tempest) {
      vael.tempest = vael.blowing = false;
      this.held = fire ? -0.5 : 0; // a breath before plain fire follows
      this.seared.clear();
    }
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
  private takeTurns(dt: number): void {
    const busy = this.attacker?.mind?.plan;
    this.dallied = busy === 'stalk' ? this.dallied + dt : 0;
    // Whoever cannot get there leaves it to one that is closer
    if (this.dallied > 12) {
      const away = (r: Fighter) => size(sub(r.state.position, this.vael.state.position)), own = away(this.attacker!);
      this.dallied = 6;
      if (this.rivals.some((r) => r.mind?.plan === 'stalk' && away(r) < own - 25)) this.attacker = undefined;
    }
    if (this.attacker && (!this.rivals.includes(this.attacker) || busy === 'cross' || busy === 'peel' || busy === 'evade' || busy === 'reel' || busy === 'flee' || busy === 'roam' || busy === 'lead')) {
      this.attacker = undefined;
      this.pause = this.rivals.length > 1 ? 0.8 : 1.8;
    }
    if (this.attacker || this.pause > 0) return;
    let near = Infinity;
    for (const r of this.rivals) {
      const far = size(sub(r.state.position, this.vael.state.position));
      if (r.mind?.plan === 'stalk' && far < near) [near, this.attacker] = [far, r];
    }
    if (this.attacker) this.call(this.attacker);
  }

  /** They cry out to each other: one calls, and another answers. */
  private call(by: Fighter): void {
    if (this.answer) return;
    const other = this.rivals.find((r) => r !== by && r.vigour > 0 && r.mind?.plan !== 'roam');
    if (!other) return;
    this.news.push({ kind: 'call', at: { ...by.state.position }, who: by });
    this.answer = { by: other, in: 0.55 };
  }

  private threaten(r: Fighter, dt: number): void {
    const { mind } = r, { vael } = this;
    if (!mind) return;
    if (r.plume) {
      if (mind.plan === 'warn' && mind.since === 0) this.news.push({ kind: 'warn', at: { ...r.mouth }, who: r });
      r.blowing = mind.plan === 'breathe';
      if (r.blowing) this.burn(r, vael, dt);
      return;
    }
    const to = sub(vael.state.position, r.mouth), far = size(to), ahead = nose(r.state);
    // Its head follows Vael as far as its neck can turn
    // A jet is there at once, but bolts must be thrown at where Vael will be
    const v = velocity(vael.state), own = velocity(r.state), t = mind.plan === 'breathe' && far > 56 ? far / RULES.bolt.speed : 0.12;
    const way = mind.prey ? unit(sub(mind.prey, r.mouth)) : unit({ x: to.x + (v.x - own.x) * t, y: to.y + (v.y - own.y) * t, z: to.z + (v.z - own.z) * t }), free = dot(way, ahead) > NECK;
    Object.assign(r.aim, free ? way : ahead);
    if (mind.plan === 'warn' && mind.since === 0) this.news.push({ kind: 'warn', at: { ...r.mouth }, who: r });
    const was = r.blowing;
    r.blowing = (mind.plan === 'breathe' && far < 56) || !!mind.scorching;
    if (mind.plan === 'breathe' && !r.blowing && !was) {
      // Too far for an arc: three bolts instead
      const n = Math.floor(mind.since / 0.36), before = Math.floor((mind.since - dt) / 0.36);
      if (n !== before && n <= 2) this.spit(r);
    }
    if (r.blowing) this.burn(r, vael, dt);
  }

  /** An arc of flame reaches for someone. */
  private burn(from: Fighter, to: Fighter, dt: number): void {
    const arc = from.plume ? { ...RULES.arc, reach: from.plume.reach, wide: from.plume.wide, hurtsVael: from.plume.hurts } : RULES.arc, way = sub(to.state.position, from.mouth), far = size(way);
    if (far > arc.reach || to.vigour <= 0) return;
    if (dot(way, from.aim) / Math.max(far, 0.1) < Math.cos(arc.wide + 4 / Math.max(far, 6))) return;
    if (this.ground.open(from.mouth, to.state.position) < 1) return;
    if (to === this.vael && to.state.spinSide !== 0) return this.parry(from);
    // Flame has weight: it shoves, and buffets again and again
    const jolt = Math.floor(this.age / 0.4) !== Math.floor((this.age - dt) / 0.4);
    this.hurt(to, (from.bite ?? 1) * (to === this.vael ? arc.hurtsVael : arc.hurts) * (1 - (0.5 * far) / arc.reach) * dt, along({ x: 0, y: 0, z: 0 }, from.aim, jolt ? 6 : 9 * dt), jolt ? 0.4 : 0, jolt ? 'hit' : 'scorch');
  }

  /** Tempest-Fire on a rival: a heavy blow when it strikes, and more as it goes on. */
  private sear(r: Fighter, dt: number): void {
    const { tempest } = RULES, { vael } = this;
    if (r.vigour <= 0) return;
    const end = along(vael.mouth, vael.aim, vael.reach);
    if (distanceToWay(r.state.position, vael.mouth, end) > tempest.wide * (r.bulk ?? 1)) return;
    const since = this.age - (this.seared.get(r) ?? -9), first = since > 1.2, much = tempest.hurts * dt + (since > tempest.every ? tempest.strikes : 0);
    if (since <= tempest.every) return this.hurt(r, much, along({ x: 0, y: 0, z: 0 }, vael.aim, 14 * dt), 0, 'scorch');
    this.seared.set(r, this.age);
    this.news.push({ kind: 'sear', at: { ...r.state.position }, who: r });
    this.hurt(r, much, along({ x: 0, y: 2, z: 0 }, vael.aim, first ? tempest.push : 5), first ? 0.95 : 0.4, 'hit');
    if (first && r.vigour > 0) r.mind?.become('reel');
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
    who.vigour = Math.max(0, who.vigour - (much * (who.mind?.open ? RULES.open : 1)) / (who.tough ?? 1));
    if (who.least !== undefined) who.vigour = Math.max(who.vigour, who.least);
    // Whoever leads the player on has not begun to fight yet
    if (who.mind?.plan === 'lead') who.vigour = Math.max(who.vigour, 0.55);
    who.unhurt = 0;
    if (who.mind && !who.stout && who.vigour < RULES.heart.least + RULES.heart.each * this.fled) who.vigour = 0;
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
      this.fled++;
      // The rest of the pack sees it and scatters for a moment
      for (const r of this.rivals) if (r !== who && r.vigour > 0 && !r.stout && r.mind?.plan !== 'roam') r.mind?.become('peel');
      this.news.push({ kind: 'beaten', at: { ...who.state.position }, who });
    }
  }

  /** Bodies meet. */
  private touch(dt: number): void {
    const { body } = RULES, { vael } = this;
    this.bumped -= dt;
    for (const r of this.rivals) {
      const way = sub(r.state.position, vael.state.position), far = size(way);
      if (far > body.near * Math.sqrt(r.bulk ?? 1) || this.bumped > 0) continue;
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
        if (who === vael && vael.state.spinSide !== 0 && near < 11.5) {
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
        if (near > (who === vael ? 6 : bolt.reach * (who.bulk ?? 1))) continue;
        this.hurt(who, (b.by.bite ?? 1) * (who === vael ? bolt.hurtsVael : bolt.hurts), along({ x: 0, y: 2, z: 0 }, unit(b.going), who === vael ? 12 : 11), who === vael ? 0.6 : 0.55, 'hit');
        if (who.vigour > 0 && (who.mind?.plan === 'warn' || who.mind?.plan === 'raze')) who.mind.become('reel'); // a hit in time stops the breath
        done = true;
      }
      if (!done && this.ground.open(b.at, next) < 1) done = true;
      Object.assign(b.at, next);
      if (!done) continue;
      this.news.push({ kind: 'spent', at: { ...b.at }, who: b.by });
      bolts.splice(i, 1);
    }
  }

  /** Pulling out of a fast dive close to a rival throws a wall of air at it. */
  private dive(dt: number): void {
    const { dive } = RULES, { state: s } = this.vael;
    this.dived = s.pitch < -0.45 && s.airspeed > dive.speed ? 0 : this.dived + dt;
    if (this.boomed > 0 || this.dived > 1.1 || s.load < dive.load || s.airspeed < dive.speed * 0.9) return;
    const near = this.rivals.filter((r) => r.vigour > 0 && size(sub(r.state.position, s.position)) < dive.reach * Math.sqrt(r.bulk ?? 1));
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

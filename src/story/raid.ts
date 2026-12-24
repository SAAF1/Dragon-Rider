import { wrap, type Vec3 } from '../physics/flightModel';

/**
 * The raid on Skarhold: two Crimson Sky-Drakes against Vael. One dives on the decks while the other hunts the player,
 * and they take turns. Pure numbers in metres and seconds; drakes.ts draws them.
 */
export const RAID = {
  /** Resolve that a drake has, and what takes it away. */
  resolve: 22, bolt: 1, shock: 4, parried: 5,
  /** A blow during a dive on the village breaks it off, and for a moment every hit counts double. */
  reel: 1.7,
  health: 6, mend: 9,
  /** Ember bolts: seconds between them, m/s on top of Vael's own speed, and how far and how wide Vael finds a target alone. */
  every: 0.42, pace: 95, reach: 190, cone: 0.5, hit: 6.5,
  /** Wildfire: slow enough to see coming. */
  warn: 0.9, fire: 46, burns: 6.5, parry: 17,
  /** Coming past this close and this fast throws a drake over. */
  close: 15, fast: 38, again: 2.5,
} as const;

export type Mood = 'circle' | 'dive' | 'burn' | 'pull' | 'hunt' | 'warn' | 'reel' | 'flee' | 'gone';
export interface Raider extends Vec3 {
  heading: number; pitch: number; bank: number; speed: number;
  mood: Mood; time: number; resolve: number;
  /** Which deck it dives on. */
  target: number;
  /** Seconds until it may spit again, and until another shock wave can catch it. */
  rest: number; shocked: number;
}
export interface Bolt extends Vec3 { vx: number; vy: number; vz: number; left: number; /** The drake it seeks, or -1 for Vael. */ at: number; /** Struck back by Vael's wings. */ parried: boolean }
export interface Flyer extends Vec3 { heading: number; pitch: number; speed: number; rolling: boolean }

export interface RaidEvents {
  diving(r: Raider): void; warned(r: Raider): void; spat(r: Raider): void;
  hit(r: Raider, how: 'bolt' | 'shock' | 'parry'): void; fled(r: Raider): void;
  burnt(deck: number): void; struck(b: Bolt): void; parried(): void;
}
/** Share of the way from one point to another that is free of rock. */
type Clear = (from: Vec3, to: Vec3) => number;

const SPEED: Record<Mood, number> = { circle: 25, dive: 37, burn: 30, pull: 30, hunt: 29, warn: 24, reel: 13, flee: 46, gone: 0 };
/** Radians per second that each mood can turn. */
const TURN: Record<Mood, number> = { circle: 0.75, dive: 1, burn: 0.6, pull: 0.8, hunt: 0.9, warn: 0.8, reel: 0.3, flee: 0.7, gone: 0 };
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
const apart = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const ahead = (r: { heading: number; pitch: number }, far: number, from: Vec3): Vec3 => ({
  x: from.x + Math.sin(r.heading) * Math.cos(r.pitch) * far, y: from.y + Math.sin(r.pitch) * far, z: from.z + Math.cos(r.heading) * Math.cos(r.pitch) * far,
});
/** How far off a point lies from where something is heading, in radians. */
export function off(r: { heading: number; pitch: number } & Vec3, p: Vec3): number {
  const n = ahead(r, 1, { x: 0, y: 0, z: 0 }), d = Math.max(apart(r, p), 0.01);
  return Math.acos(clamp((n.x * (p.x - r.x) + n.y * (p.y - r.y) + n.z * (p.z - r.z)) / d, -1, 1));
}

export class Raid {
  readonly raiders: Raider[];
  readonly bolts: Bolt[] = [];
  health: number = RAID.health;
  /** Decks set on fire so far. */
  readonly burning = new Set<number>();
  private ready = 0;
  private unhurt = 0;
  private hunter = 1;
  private readonly look: { up: boolean; in: number }[];

  constructor(private readonly middle: Vec3, private readonly decks: readonly Vec3[], private readonly on: RaidEvents, private readonly clear: Clear = () => 1) {
    this.raiders = [0, 1].map((i) => ({
      x: middle.x + (i ? 90 : -60), y: middle.y + 45, z: middle.z + (i ? 40 : 110), heading: i ? 2.6 : 3.4, pitch: 0, bank: 0, speed: 25,
      mood: 'circle', time: i ? -9 : 2, resolve: RAID.resolve, target: i, rest: 3, shocked: 0,
    }));
    this.look = this.raiders.map((_, i) => ({ up: false, in: i * 0.1 }));
  }

  get routed(): number {
    return this.raiders.filter((r) => r.mood === 'flee' || r.mood === 'gone').length;
  }

  /** The drake that Vael would spit at: the one nearest to straight ahead. */
  aim(vael: Flyer): number {
    let best = -1, least: number = RAID.cone;
    this.raiders.forEach((r, i) => {
      if (r.mood === 'flee' || r.mood === 'gone' || apart(r, vael) > RAID.reach) return;
      const angle = off(vael, r);
      if (angle < least) [best, least] = [i, angle];
    });
    return best;
  }

  /** Vael spits an ember. False while Vael draws breath. */
  shoot(vael: Flyer, mouth: Vec3 = vael): boolean {
    if (this.ready > 0) return false;
    this.ready = RAID.every;
    const at = this.aim(vael), foe = this.raiders[at], pace = RAID.pace + vael.speed;
    let to = ahead(vael, 100, mouth);
    if (foe) {
      // Lead the target
      const t = apart(foe, mouth) / pace;
      to = ahead(foe, foe.speed * t, foe);
    }
    this.bolts.push(this.launch(mouth, to, pace, 1.9, at, false));
    return true;
  }

  private launch(from: Vec3, to: Vec3, pace: number, left: number, at: number, parried: boolean): Bolt {
    const d = Math.max(apart(from, to), 0.01);
    return { x: from.x, y: from.y, z: from.z, vx: ((to.x - from.x) / d) * pace, vy: ((to.y - from.y) / d) * pace, vz: ((to.z - from.z) / d) * pace, left, at, parried };
  }

  update(dt: number, vael: Flyer): void {
    this.ready -= dt;
    this.unhurt += dt;
    if (this.unhurt > RAID.mend && this.health < RAID.health) this.health = Math.min(RAID.health, this.health + dt * 0.35);
    // Alone, the last drake does both
    const standing = this.raiders.filter((r) => r.mood !== 'flee' && r.mood !== 'gone');
    this.raiders.forEach((r, i) => this.think(r, i, dt, vael, standing.length));
    this.raiders.forEach((r) => this.shock(r, vael));
    for (const b of this.bolts) this.fly(b, dt, vael);
    for (let i = this.bolts.length - 1; i >= 0; i--) if (this.bolts[i]!.left <= 0) this.bolts.splice(i, 1);
  }

  private turnTo(r: Raider, mood: Mood): void {
    r.mood = mood;
    r.time = 0;
  }

  private think(r: Raider, i: number, dt: number, vael: Flyer, standing: number): void {
    if (r.mood === 'gone') return;
    r.time += dt;
    r.rest -= dt;
    r.shocked -= dt;
    const deck = this.decks[r.target % this.decks.length]!, far = apart(r, vael);
    let goal: Vec3 = r;
    switch (r.mood) {
      case 'circle': {
        const a = Math.atan2(r.x - this.middle.x, r.z - this.middle.z) + 0.6 * (i ? -1 : 1);
        goal = { x: this.middle.x + Math.sin(a) * 105, y: this.middle.y + 30 + i * 18, z: this.middle.z + Math.cos(a) * 105 };
        if (r.time < (this.hunter === i ? 1.5 : 3.5)) break;
        if (this.hunter === i && far < 420) this.turnTo(r, 'hunt');
        else if (this.hunter !== i || standing === 1) { this.turnTo(r, 'dive'); this.on.diving(r); }
        break;
      }
      case 'dive':
        goal = { x: deck.x, y: deck.y + 14, z: deck.z };
        if (apart(r, deck) < 85) this.turnTo(r, 'burn');
        else if (r.time > 12) this.turnTo(r, 'pull');
        break;
      case 'burn':
        goal = { x: deck.x, y: deck.y + 22, z: deck.z };
        if (r.time < 1.3 && apart(r, deck) > 26) break;
        this.burning.add(r.target % this.decks.length);
        this.on.burnt(r.target % this.decks.length);
        r.target++;
        this.turnTo(r, 'pull');
        break;
      case 'pull':
        goal = { x: this.middle.x, y: this.middle.y + 60, z: this.middle.z };
        if (r.time < 3) break;
        // Take turns, so that the player meets both
        if (standing > 1) this.hunter = i;
        else this.hunter = this.hunter === i ? -1 : i;
        this.turnTo(r, 'circle');
        break;
      case 'hunt':
        goal = far > 60 ? vael : ahead(vael, 60, { x: vael.x, y: vael.y + 25, z: vael.z });
        if (r.rest <= 0 && far < 170 && far > 20 && off(r, vael) < 0.6) { this.turnTo(r, 'warn'); this.on.warned(r); }
        else if (r.time > 18) { this.hunter = standing > 1 ? 1 - i : -1; this.turnTo(r, 'circle'); }
        break;
      case 'warn':
        goal = vael;
        if (r.time < RAID.warn) break;
        this.bolts.push(this.launch(ahead(r, 4, r), ahead(vael, (vael.speed * far) / (RAID.fire + r.speed), vael), RAID.fire + r.speed, 4.5, -1, false));
        this.on.spat(r);
        r.rest = 2.8;
        this.turnTo(r, 'hunt');
        break;
      case 'reel':
        goal = { x: r.x + Math.sin(r.heading) * 50, y: r.y - 26, z: r.z + Math.cos(r.heading) * 50 };
        if (r.time > RAID.reel) this.turnTo(r, 'pull');
        break;
      case 'flee':
        goal = { x: r.x * 1.2 + 400, y: r.y + 260, z: r.z - 900 };
        if (r.time > 11) this.turnTo(r, 'gone');
        break;
    }
    // Rock ahead: up and over, towards open air
    const eyes = this.look[i]!;
    if ((eyes.in -= dt) < 0) {
      eyes.in = 0.18;
      eyes.up = this.clear(r, ahead(r, r.speed * 1.9 + 8, r)) < 1;
    }
    if (eyes.up) goal = { x: r.x * 0.75 + this.middle.x * 0.25, y: r.y + 70, z: r.z * 0.75 + this.middle.z * 0.25 };

    const reach = (eyes.up ? 1.7 : TURN[r.mood]) * dt;
    const turn = clamp(wrap(Math.atan2(goal.x - r.x, goal.z - r.z) - r.heading), -reach, reach);
    r.heading = wrap(r.heading + turn);
    const climb = clamp(Math.atan2(goal.y - r.y, Math.max(Math.hypot(goal.x - r.x, goal.z - r.z), 1)), -0.9, 0.7);
    r.pitch += clamp(climb - r.pitch, -reach * 1.2, reach * 1.2);
    // Right turns lower the heading and drop the right wing
    const lean = r.mood === 'reel' ? Math.sin(r.time * 7) * 1.1 : clamp((-turn / Math.max(dt, 1e-4)) * 1.15, -1.05, 1.05);
    r.bank += (lean - r.bank) * (1 - Math.exp(-4 * dt));
    r.speed += (SPEED[r.mood] - r.speed) * (1 - Math.exp(-1.6 * dt));
    Object.assign(r, ahead(r, r.speed * dt, r));
  }

  private hurt(r: Raider, by: number, how: 'bolt' | 'shock' | 'parry'): void {
    if (r.mood === 'flee' || r.mood === 'gone') return;
    r.resolve = Math.max(0, r.resolve - by * (r.mood === 'reel' ? 2 : 1));
    this.on.hit(r, how);
    if (r.resolve <= 0) {
      this.turnTo(r, 'flee');
      this.on.fled(r);
    } else if (how !== 'bolt' || r.mood === 'dive' || r.mood === 'burn' || r.mood === 'warn') this.turnTo(r, 'reel');
  }

  /** Vael sweeps past out of a dive. */
  private shock(r: Raider, vael: Flyer): void {
    if (r.shocked > 0 || vael.speed < RAID.fast || apart(r, vael) > RAID.close) return;
    r.shocked = RAID.again;
    this.hurt(r, RAID.shock, 'shock');
  }

  private fly(b: Bolt, dt: number, vael: Flyer): void {
    b.left -= dt;
    const foe = b.at < 0 ? vael : this.raiders[b.at];
    if (foe) {
      // Bends a little towards what it seeks; wildfire only at first, so that a turn shakes it off
      const d = Math.max(apart(b, foe), 0.01), pace = Math.hypot(b.vx, b.vy, b.vz), share = 1 - Math.exp(-(b.at < 0 ? (b.left > 2.5 ? 1.8 : 0) : b.parried ? 6 : 3.2) * dt);
      b.vx += (((foe.x - b.x) / d) * pace - b.vx) * share;
      b.vy += (((foe.y - b.y) / d) * pace - b.vy) * share;
      b.vz += (((foe.z - b.z) / d) * pace - b.vz) * share;
    }
    const from = { x: b.x, y: b.y, z: b.z };
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    if (this.clear(from, b) < 1) { b.left = 0; return; }
    if (b.at < 0) {
      const d = apart(b, vael);
      if (vael.rolling && d < RAID.parry) {
        // Wings snap it back at whoever is nearest
        const back = this.raiders.map((r, i) => ({ i, d: r.mood === 'flee' || r.mood === 'gone' ? Infinity : apart(r, b) })).sort((p, q) => p.d - q.d)[0]!;
        if (back.d < Infinity) Object.assign(b, this.launch(b, this.raiders[back.i]!, 110, 3, back.i, true));
        else b.left = 0;
        this.on.parried();
      } else if (d < RAID.burns) {
        b.left = 0;
        this.health = Math.max(0, this.health - 1);
        this.unhurt = 0;
        this.on.struck(b);
      }
      return;
    }
    this.raiders.forEach((r) => {
      if (b.left <= 0 || r.mood === 'gone' || r.mood === 'flee') return;
      // Between two moments a fast bolt may cross the whole drake
      const vx = b.x - from.x, vy = b.y - from.y, vz = b.z - from.z, k = clamp(((r.x - from.x) * vx + (r.y - from.y) * vy + (r.z - from.z) * vz) / Math.max(vx * vx + vy * vy + vz * vz, 1e-6), 0, 1);
      if (Math.hypot(from.x + vx * k - r.x, from.y + vy * k - r.y, from.z + vz * k - r.z) > RAID.hit) return;
      b.left = 0;
      this.hurt(r, b.parried ? RAID.parried : RAID.bolt, b.parried ? 'parry' : 'bolt');
    });
  }
}

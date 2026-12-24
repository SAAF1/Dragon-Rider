import type { Rail } from '../play/rail';
import { idlePilot, TUNING, wrap, type FlightState, type Pilot, type Tuning, type Vec3 } from '../physics/flightModel';

/**
 * What a rival dragon is up to. A fight has a beat that the player can learn: the pack flies along in front and to the sides, one roars and cuts
 * in, breathes as it slides across the player's bow, and then runs off with its back open. Whoever is chased breaks, dives and slips through arches.
 * Those that wait for their turn may dive on something on the ground meanwhile: raze.
 */
export type Plan = 'roam' | 'stalk' | 'warn' | 'breathe' | 'cross' | 'peel' | 'evade' | 'reel' | 'flee' | 'lead' | 'raze';

export interface Quarry { position: Vec3; velocity: Vec3 }
/** A hole in the rock to fly through. heading: either way along it. */
export interface Gate { x: number; y: number; z: number; heading: number }
export interface Senses {
  quarry?: Quarry | undefined;
  /** Whether it may attack. The others keep to the side meanwhile, so that the player is never burnt from two sides at once. */
  turn: boolean;
  /** Share of a straight way that is free of rock. */
  open(from: Vec3, to: Vec3): number;
  /** Something on the ground to set on fire while it is not its turn to attack. */
  prey?: Vec3 | undefined;
  /** The place it circles when nothing is going on. */
  home: Vec3;
  gates?: readonly Gate[] | undefined;
}

export const SIGHT = 420, LOST = 950;
/** Seconds of roar and glowing throat before a breath, and of the breath. */
export const WARNING = 1.05, BREATH = 1.3;
/** Seconds that it runs on ahead after a breath, spent, with its back to the player. */
export const SPENT = 3.2;
const LASTS: Partial<Record<Plan, [seconds: number, next: Plan]>> = { warn: [WARNING, 'breathe'], breathe: [BREATH, 'cross'], cross: [SPENT, 'peel'], peel: [2, 'stalk'], evade: [4.6, 'peel'], reel: [1.5, 'evade'] };
const JOUST: typeof LASTS = { warn: [0.95, 'breathe'], breathe: [1.25, 'peel'], peel: [3.4, 'stalk'], reel: [1.2, 'peel'] };
/** It breathes from within this distance, and from further off once it has tried for a while: then it throws bolts. */
const FIRE_AT = 90, BOLD_AT = 165;
/** Where a drake of the pack flies along: metres ahead of the player, and to the side. */
const AHEAD = 54, ASIDE = 30;
const FLOOR = 24;
/** Seconds that it waits for its turn before it dives on the prey, and within what distance it breathes on it and pulls out. */
const BORED = 4, SCORCH_AT = 115, PULL_OUT = 62;

type Jink = 'break' | 'dive' | 'climb' | 'gate';

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
const size = (v: Vec3) => Math.hypot(v.x, v.y, v.z);

/** Wild ones are fast on the straight, to get ahead of Vael, and can stand on a wingtip for a moment when they cut in. */
export const WILD: Tuning = { ...TUNING, thrust: 22, thrustEnds: 82, cruise: 25, bank: (77 * Math.PI) / 180, maxLoad: 5.4, lift: 0.105 };
/** How much of that bank they use in ordinary flight. */
const EASY = 0.76;

/** Ask for a flight along way at about pace m/s. hard: 1 throws it into the turn with all it has. brake: slow down for a tighter turn. */
export function steer(s: FlightState, way: Vec3, pace: number, pilot: Pilot, hard = EASY, brake = hard === 1): void {
  const off = wrap(Math.atan2(way.x, way.z) - s.heading), climb = Math.atan2(way.y, Math.hypot(way.x, way.z));
  pilot.roll = clamp(-off * 2.4, -hard, hard);
  // First turn, then climb: a dragon that looks straight up while it banks hard only stalls
  const wish = clamp(climb > 0 ? climb / TUNING.climb : climb / TUNING.dive, -1, 1);
  pilot.pitch = Math.abs(off) > 1.4 ? wish * 0.4 : wish;
  pilot.beat = s.airspeed < pace || climb > 0.12 ? 1 : 0;
  pilot.tuck = climb < -0.5 && s.airspeed < pace ? 0.8 : 0;
  // Whoever throws itself into a turn without braking only brakes when it is far too fast
  pilot.flare = climb <= -0.3 ? 0 : hard === 1 && !brake ? (s.airspeed > pace + 10 ? 0.6 : 0) : clamp((s.airspeed - pace - 3) / 10, 0, 0.7);
  // Brake into a sharp turn: slower is tighter
  if (brake && Math.abs(off) > 0.6 && s.airspeed > 27) Object.assign(pilot, { flare: 0.75, beat: 0 });
  pilot.gust = 0;
}

/** Whoever flies a rival: tells the fight what it is up to, and steers. */
export interface Brain { plan: Plan; since: number; readonly pilot: Pilot; become(plan: Plan): void; rail?: Rail | undefined; readonly prey?: Vec3 | undefined; readonly scorching?: boolean; readonly razed?: number; /** Its back is turned: the moment to strike. */ readonly open?: boolean; lead?(course: readonly Vec3[]): void; think(s: FlightState, senses: Senses, dt: number): Pilot }

/** Flies one rival. Decides now and then, steers all the time. */
export class Mind implements Brain {
  plan: Plan = 'roam';
  /** Seconds since the plan was made. */
  since = 0;
  readonly pilot = idlePilot();
  /** The side of the player that it keeps to, 1 for the left. */
  side: 1 | -1;
  /** Its place above or below the others, in metres. */
  private readonly tier: number;
  private readonly way = { x: 0, y: 0, z: 1 };
  private readonly around = { x: 0, y: 0, z: 1 };
  private readonly ahead = { x: 0, y: 0, z: 0 };
  /** Where the player flies, level and 1 long. */
  private readonly front = { x: 0, z: 1 };
  private looked = 0;
  private dodging = 0;
  /** Seconds that it has been trying to get at Vael, and until it changes sides. */
  private trying = 0;
  private swap: number;
  /** Seconds that Vael has been on its tail. */
  private chased = 0;
  private jink: Jink = 'break';
  private jinked = 0;
  private gate?: { x: number; y: number; z: number; dx: number; dz: number } | undefined;
  private idle = 0;
  /** What it is diving on, and whether its fire reaches it by now. */
  prey?: Vec3 | undefined;
  scorching = false;
  private diving = false;
  /** Times that it finished setting its prey on fire. */
  razed = 0;

  /** jousts: it attacks head on, like a knight, breaks off past the player and comes round again. Friends do that. The wild cut across the bow instead. */
  constructor(private readonly random: () => number, private readonly pace = 40, private readonly jousts = false) {
    this.side = random() < 0.5 ? 1 : -1;
    this.tier = jousts ? 0 : (random() - 0.35) * 26;
    this.swap = jousts ? Infinity : 3 + random() * 5;
  }

  /** Its back is turned and its breath spent: this is the moment to strike. */
  get open(): boolean {
    return this.plan === 'cross' || this.plan === 'reel';
  }

  /** Fly past some places, just ahead of the player, and turn to fight after the last. */
  lead(course: readonly Vec3[]): void {
    this.course = [...course];
    this.become('lead');
  }
  private course: Vec3[] = [];

  become(plan: Plan): void {
    if (this.plan === 'lead' && plan !== 'lead' && this.course.length) return;
    if (this.plan === 'flee' || this.plan === plan) return;
    this.plan = plan;
    this.since = 0;
    this.chased = 0;
    if (plan === 'evade') this.jinked = 0;
    if (plan === 'cross') this.side = this.side === 1 ? -1 : 1; // it has just crossed over
  }

  think(s: FlightState, senses: Senses, dt: number): Pilot {
    this.since += dt;
    const { quarry, home } = senses, { position: p } = s, { way, front, pilot } = this;
    const to = quarry ? { x: quarry.position.x - p.x, y: quarry.position.y - p.y, z: quarry.position.z - p.z } : { x: 0, y: 0, z: 0 };
    const far = quarry ? size(to) : Infinity, lasts = (this.jousts && JOUST[this.plan]) || LASTS[this.plan];
    // It holds its breath until it is close enough to burn
    if (lasts && this.since > lasts[0] && !(!this.jousts && this.plan === 'warn' && far > 54 && this.since < 2)) this.become(quarry ? lasts[1] : 'roam');
    if (this.plan === 'roam' && far < SIGHT) this.become('stalk');
    if (far > LOST && this.plan !== 'flee' && this.plan !== 'lead' && this.plan !== 'raze') this.become('roam');

    const { prey } = senses, down = prey && { x: prey.x - p.x, y: prey.y + 14 - p.y, z: prey.z - p.z }, drop = down ? size(down) : 0;
    this.idle = prey && !senses.turn && (this.plan === 'stalk' || this.plan === 'roam') ? this.idle + dt : 0;
    if (this.idle > BORED) this.become('raze');
    // It dives from some way off, so that its roar is heard before the fire comes. Too close, it first swings out and up
    if (this.plan !== 'raze') this.diving = false;
    else if (!this.diving && drop > SCORCH_AT + 35) { this.diving = true; this.since = 0; }
    this.prey = this.plan === 'raze' ? prey : undefined;
    this.scorching = this.plan === 'raze' && this.diving && drop < SCORCH_AT;
    if (this.plan === 'raze' && (!down || (this.diving && drop < PULL_OUT) || this.since > 20)) {
      if (this.scorching) this.razed++;
      this.scorching = this.diving = false;
      this.idle = 0;
      this.become('peel');
    }

    let pace = this.pace;
    const { side } = this;
    if (this.plan === 'raze' && down) {
      if (this.diving) Object.assign(way, down);
      else { way.x = Math.sin(s.heading) - down.x / drop; way.y = 0.35; way.z = Math.cos(s.heading) - down.z / drop; }
      pace = 44;
    } else if (this.plan === 'roam' || !quarry) {
      // Wide rounds about home, never quite level
      const out = { x: p.x - home.x, z: p.z - home.z }, r = Math.max(Math.hypot(out.x, out.z), 1), in_ = clamp((r - 230) / 160, -0.7, 1.6);
      way.x = (out.z / r) * side - (out.x / r) * in_;
      way.z = (-out.x / r) * side - (out.z / r) * in_;
      way.y = clamp((home.y + 45 * Math.sin(this.since * 0.21) - p.y) / 160, -0.35, 0.35);
      pace = 27;
    } else {
      const v = quarry.velocity, flat = Math.hypot(v.x, v.z);
      if (flat > 4) { front.x = v.x / flat; front.z = v.z / flat; }
      // Left of the player is (front.z, -front.x)
      const leftX = front.z, leftZ = -front.x;
      const spot = (on: number, left: number, up: number) => {
        way.x = to.x + front.x * on + leftX * left;
        way.y = to.y + up;
        way.z = to.z + front.z * on + leftZ * left;
        return size(way);
      };
      // Keep a place that moves along with the player: fly as the player does, and a little towards it
      const join = (gap: number, haste: number) => {
        const k = Math.min(haste, 34 / Math.max(gap, 1)), speed = Math.max(flat, 23);
        let on = way.x * front.x + way.z * front.z, left = way.x * leftX + way.z * leftZ;
        // Too far ahead it slows down and waits. Only from far off does it turn round to meet them, or it would be lost behind the player
        on = Math.max(speed + on * k, before > 115 ? -22 : 17);
        left = clamp(left * k, -Math.max(on, 17) * 1.1, Math.max(on, 17) * 1.1);
        way.x = front.x * on + leftX * left; way.y = v.y * 0.5 + way.y * k; way.z = front.z * on + leftZ * left;
        return clamp(size(way), 21, 66);
      };
      const before = -(to.x * front.x + to.z * front.z); // metres that it is ahead of the player
      // Vael sits on its tail and closes in
      const hunted = far < 120 && before > 0.95 * far && (front.x * s.air.x + front.z * s.air.z) > 0.55 * size(s.air);
      this.chased = hunted ? this.chased + dt : Math.max(0, this.chased - dt * 2);
      if (this.plan === 'stalk' && this.chased > 1.1 && !this.jousts) this.become('evade');
      if (this.plan === 'peel' && this.chased > 1.6 && !this.jousts) this.become('evade');

      if (this.plan === 'lead') {
        const next = this.course[0]!;
        way.x = next.x - p.x; way.y = next.y - p.y + 8 * Math.sin(this.since * 1.1); way.z = next.z - p.z;
        // Never lost and never caught: it looks round and waits
        pace = clamp(Math.max(flat, 26) + (62 - (before > 0 ? far : -far)) * 0.55, 21, 60);
        if (Math.hypot(way.x, way.y, way.z) < 60) this.course.shift();
        if (!this.course.length) this.become('stalk');
      } else if (this.plan === 'flee') {
        // Away to one side and up, looking over the shoulder
        const level = Math.max(Math.hypot(to.x, to.z), 1);
        way.x = (to.z / level) * side * 0.6 - to.x / level;
        way.z = (-to.x / level) * side * 0.6 - to.z / level;
        way.y = 0.32;
        pace = 62;
      } else if (this.jousts && (this.plan === 'warn' || this.plan === 'breathe')) {
        // At where they will be by the time the flames get there
        const lead = clamp(far / 75, 0, 1.4);
        way.x = to.x + v.x * lead; way.y = to.y + v.y * lead; way.z = to.z + v.z * lead;
        pace = clamp(Math.max(size(v), 12) + (far - 50) * 0.35, 24, 64);
      } else if (this.jousts && this.plan === 'peel') {
        // Away to one side and up, looking over the shoulder
        const level = Math.max(Math.hypot(to.x, to.z), 1);
        way.x = (to.z / level) * side - (to.x / level) * 0.35; way.y = clamp((quarry.position.y + 32 - p.y) / 70, -0.4, 0.5); way.z = (-to.x / level) * side - (to.z / level) * 0.35;
        pace = 60;
      } else if (this.plan === 'peel') {
        // Out and up on its own side, in a wide arc that brings it back in front
        const gap = spot(AHEAD + 26, side * (ASIDE + 34), 26 + this.tier);
        pace = join(gap, 0.4);
      } else if (this.plan === 'evade') {
        pace = this.dodge(s, senses, far, dt);
      } else if (this.plan === 'cross') {
        // On ahead with little weaves, neither fast nor sharp
        const gap = spot(50, side * (8 + 9 * Math.sin(this.since * 1.7)), 6 + 9 * Math.sin(this.since * 1.25 + 1));
        pace = join(gap, this.since < 1.2 ? 1.1 : 0.4);
      } else if (this.plan === 'warn' || this.plan === 'breathe') {
        // It roars, brakes and slides across the player's bow with its flank to them and its neck bent round. So it is never lost
        // behind them, and all it has to do afterwards is to turn away
        // Towards the end of its breath it leans away already and gathers speed, looking back over its shoulder
        const away = this.plan === 'breathe' ? clamp((this.since - 0.35) / 0.6, 0, 1) : 0, close = this.plan === 'breathe' ? 44 : 52;
        const on = clamp(flat + (close - before) * 1.2, 12, 56) * (1 - away) + (flat + 16) * away, across = clamp((-side * 9 + to.x * leftX + to.z * leftZ) * 1.3, -26, 26) * (1 - 0.35 * away);
        way.x = front.x * on + leftX * across; way.y = v.y + (to.y + 5) * 0.8; way.z = front.z * on + leftZ * across;
        pace = clamp(size(way), 26, 58);
        if (this.plan === 'breathe' && before < 30) this.become('cross');
      } else {
        this.swap -= dt;
        const weave = Math.sin(this.since * 0.9 + this.tier);
        this.trying = senses.turn ? this.trying + (far < 240 ? dt : 0) : Math.max(0, this.trying - dt * 0.25);
        if (senses.turn) {
          // Into place for a pass: ahead and to the side, where the player sees it coming
          const gap = spot(clamp(40 + flat, 64, 84), side * 34, 9);
          pace = join(gap, 0.55);
          // Only from where the player can see it coming: well in front, and not far above or below
          const seen = before > 0.42 * far && Math.abs(to.y) < 0.4 * far;
          const reach = FIRE_AT + (BOLD_AT - FIRE_AT) * clamp((this.trying - 6) / 6, 0, 1);
          if (far < reach && ((gap < 34 && seen) || (this.trying > 5 && seen) || this.trying > 12)) this.become('warn');
        } else {
          if (this.swap < 0) {
            // Over to the other side, right across the player's view
            this.swap = 4 + this.random() * 5;
            this.side = side === 1 ? -1 : 1;
          }
          const gap = spot(AHEAD + 14 * weave, this.side * (ASIDE + 12 * weave), 12 + this.tier + 12 * Math.cos(this.since * 0.7));
          pace = join(gap, 0.42);
        }
      }
      const close = this.jousts ? 45 : 30;
      if (far < close && this.plan !== 'reel' && !(this.jousts && this.plan === 'breathe')) {
        // Give way before wings touch
        const l = Math.max(size(way), 1), room = ((close - far) / close) * (this.jousts ? 2.2 : 2.4) * l, f = Math.max(far, 1);
        way.x -= (to.x / f) * room; way.y += (to.y > 0 ? -0.7 : 0.7) * room; way.z -= (to.z / f) * room;
      }
    }
    const long = Math.max(size(way), 1e-3);
    way.x /= long; way.y /= long; way.z /= long;
    if (p.y < FLOOR + 18) way.y = Math.max(way.y, (FLOOR + 18 - p.y) / 40);
    // What it dives on stands on rock, which is not in the way until it pulls out
    this.avoid(s, senses, dt, this.diving ? Math.max(drop - 34, 20) : Infinity);
    const leaves = (this.plan === 'cross' && this.since < 1.2) || (this.plan === 'breathe' && this.since > 0.5), attacks = this.plan === 'warn' || this.plan === 'breathe' || this.diving;
    if (this.jousts) steer(s, this.dodging > 0 ? this.around : way, pace, pilot, 1, false);
    else steer(s, this.dodging > 0 ? this.around : way, pace, pilot, attacks || leaves || (this.jinked > 0 && this.plan === 'evade' && this.jink === 'break') ? 1 : EASY, !leaves && (attacks || this.plan === 'evade'));
    if (this.plan === 'reel' && this.jousts) Object.assign(pilot, { beat: 0, flare: 0.8, tuck: 0, pitch: -0.2 });
    else if (this.plan === 'reel') {
      // Knocked out of the air for a moment, wings anywhere. Then they snap open and catch it
      if (this.since < 0.6) Object.assign(pilot, { beat: 0, flare: 0, tuck: 0.75, pitch: -0.55, roll: side });
      else Object.assign(pilot, { beat: 1, flare: this.since < 0.9 ? 0.7 : 0, tuck: 0, pitch: 0.55, roll: -side * 0.25 });
      if (p.y < FLOOR + 30) Object.assign(pilot, { tuck: 0, pitch: 0.8, beat: 1 });
    } else if (this.plan === 'evade' && this.jink === 'break' && this.jinked < 0.7) pilot.roll = side;
    return pilot;
  }

  /** Shake off whoever is behind: one sharp move after another, and through a hole in the rock if there is one ahead. */
  private dodge(s: FlightState, senses: Senses, far: number, dt: number): number {
    const { way } = this, { position: p, air } = s, flat = Math.max(Math.hypot(air.x, air.z), 1), hx = air.x / flat, hz = air.z / flat;
    this.jinked -= dt;
    if (this.jinked <= 0) {
      this.gate = this.holeAhead(p, hx, hz, senses);
      const low = p.y < FLOOR + 90, luck = this.random();
      this.jink = this.gate ? 'gate' : luck < 0.45 ? 'break' : luck < 0.75 && !low ? 'dive' : 'climb';
      this.jinked = this.gate ? 6 : 0.9 + this.random() * 0.8;
      this.side = this.side === 1 ? -1 : 1;
    }
    const { side, gate } = this;
    if (this.jink === 'gate' && gate) {
      const past = (p.x - gate.x) * gate.dx + (p.z - gate.z) * gate.dz;
      // First onto the line that leads through, then through and on
      const on = past < -55 ? Math.min(past + 60, -20) : 90;
      way.x = gate.x + gate.dx * on - p.x; way.y = gate.y - p.y; way.z = gate.z + gate.dz * on - p.z;
      if (past > 30) this.jinked = 0;
      this.since = Math.min(this.since, 3.5); // it does not give up half way
      return 54;
    }
    const turn = this.jink === 'break' ? 1.25 : 0.4;
    way.x = hx * Math.cos(turn) + hz * Math.sin(turn) * side;
    way.z = hz * Math.cos(turn) - hx * Math.sin(turn) * side;
    way.y = this.jink === 'dive' ? -0.95 : this.jink === 'climb' ? 0.75 : 0.05;
    return far < 60 ? 58 : 48;
  }

  private holeAhead(p: Vec3, hx: number, hz: number, { gates, open }: Senses): typeof this.gate {
    let best: typeof this.gate, near = 420;
    for (const g of gates ?? []) {
      const x = g.x - p.x, z = g.z - p.z, d = Math.hypot(x, g.y - p.y, z);
      if (d > near || d < 70 || (x * hx + z * hz) / Math.max(Math.hypot(x, z), 1) < 0.45) continue;
      const dx = Math.sin(g.heading), dz = Math.cos(g.heading), way = dx * x + dz * z < 0 ? -1 : 1;
      if (open(p, { x: g.x - dx * way * 60, y: g.y, z: g.z - dz * way * 60 }) < 1) continue;
      best = { x: g.x, y: g.y, z: g.z, dx: dx * way, dz: dz * way };
      near = d;
    }
    return best;
  }

  /** Look where it is going a few times a second, and choose the clearest way past rock. */
  private avoid(s: FlightState, senses: Senses, dt: number, atMost: number): void {
    this.dodging -= dt;
    this.looked -= dt;
    if (this.looked > 0) return;
    this.looked = 0.16 + this.random() * 0.06;
    const { position: p, air } = s, { way, around, ahead } = this, reach = Math.min(Math.max(size(air) * 2.3, 45), atMost);
    const share = (x: number, y: number, z: number) => {
      ahead.x = p.x + x * reach; ahead.y = p.y + y * reach; ahead.z = p.z + z * reach;
      return senses.open(p, ahead);
    };
    const v = Math.max(size(air), 1);
    if (share(air.x / v, air.y / v, air.z / v) >= 1 && share(way.x, way.y, way.z) >= 1) return;
    let best = -1;
    for (const [turn, lift] of [[0, 0.75], [0.6, 0.15], [-0.6, 0.15], [1.2, 0.2], [-1.2, 0.2], [2, 0.3], [-2, 0.3], [0, 2]] as const) {
      const c = Math.cos(turn), k = Math.sin(turn), x = way.x * c + way.z * k, z = way.z * c - way.x * k, y = Math.max(way.y, 0) + lift, l = Math.hypot(x, y, z);
      const free = share(x / l, y / l, z / l) - Math.abs(turn) * 0.04;
      if (free <= best) continue;
      best = free;
      around.x = x / l; around.y = y / l; around.z = z / l;
    }
    this.dodging = 0.7;
  }
}

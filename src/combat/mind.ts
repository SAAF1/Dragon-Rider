import type { Rail } from '../play/rail';
import { idlePilot, TUNING, wrap, type FlightState, type Pilot, type Vec3 } from '../physics/flightModel';

/** What a rival dragon is up to. It always shows what comes next: a breath follows a roar, and after an attack it turns away. */
export type Plan = 'roam' | 'stalk' | 'warn' | 'breathe' | 'peel' | 'reel' | 'flee' | 'raze';

export interface Quarry { position: Vec3; velocity: Vec3 }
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
}

export const SIGHT = 420, LOST = 950;
/** Seconds of roar and glowing throat before a breath, and of the breath. */
export const WARNING = 0.95, BREATH = 1.25;
const LASTS: Partial<Record<Plan, [seconds: number, next: Plan]>> = { warn: [WARNING, 'breathe'], breathe: [BREATH, 'peel'], peel: [3.4, 'stalk'], reel: [1.2, 'peel'] };
/** It breathes from within this distance, and turns away nearer than that. */
const FIRE_AT = 78, TOO_NEAR = 24;
const FLOOR = 24;
/** Seconds that it waits for its turn before it dives on the prey, and within what distance it breathes on it and pulls out. */
const BORED = 4, SCORCH_AT = 115, PULL_OUT = 62;

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
const size = (v: Vec3) => Math.hypot(v.x, v.y, v.z);

/** Ask for a flight along way at about pace m/s. */
export function steer(s: FlightState, way: Vec3, pace: number, pilot: Pilot): void {
  const off = wrap(Math.atan2(way.x, way.z) - s.heading), climb = Math.atan2(way.y, Math.hypot(way.x, way.z));
  pilot.roll = clamp(-off * 2.4, -1, 1);
  // First turn, then climb: a dragon that looks straight up while it banks hard only stalls
  const wish = clamp(climb > 0 ? climb / TUNING.climb : climb / TUNING.dive, -1, 1);
  pilot.pitch = Math.abs(off) > 1.4 ? wish * 0.4 : wish;
  pilot.beat = s.airspeed < pace || climb > 0.12 ? 1 : 0;
  pilot.tuck = climb < -0.5 && s.airspeed < pace ? 0.8 : 0;
  pilot.flare = s.airspeed > pace + 10 && climb > -0.3 ? 0.6 : 0;
  pilot.gust = 0;
}

/** Whoever flies a rival: tells the fight what it is up to, and steers. */
export interface Brain { plan: Plan; since: number; readonly pilot: Pilot; become(plan: Plan): void; rail?: Rail | undefined; readonly prey?: Vec3 | undefined; readonly scorching?: boolean; readonly razed?: number; think(s: FlightState, senses: Senses, dt: number): Pilot }

/** Flies one rival. Decides now and then, steers all the time. */
export class Mind implements Brain {
  plan: Plan = 'roam';
  /** Seconds since the plan was made. */
  since = 0;
  readonly pilot = idlePilot();
  private side: 1 | -1;
  private readonly way = { x: 0, y: 0, z: 1 };
  private readonly around = { x: 0, y: 0, z: 1 };
  private readonly ahead = { x: 0, y: 0, z: 0 };
  private looked = 0;
  private dodging = 0;
  /** Seconds that it has been trying to get at Vael. */
  private trying = 0;
  private idle = 0;
  /** What it is diving on, and whether its fire reaches it by now. */
  prey?: Vec3 | undefined;
  scorching = false;
  /** Times that it finished setting its prey on fire. */
  razed = 0;

  constructor(private readonly random: () => number, private readonly pace = 40) {
    this.side = random() < 0.5 ? 1 : -1;
  }

  become(plan: Plan): void {
    if (this.plan === 'flee' || this.plan === plan) return;
    this.plan = plan;
    this.since = 0;
    if (plan === 'peel') this.side = this.random() < 0.5 ? 1 : -1;
  }

  think(s: FlightState, senses: Senses, dt: number): Pilot {
    this.since += dt;
    const { quarry, home } = senses, { position: p } = s, { way, side } = this;
    const lasts = LASTS[this.plan];
    if (lasts && this.since > lasts[0]) this.become(quarry ? lasts[1] : 'roam');
    const to = quarry ? { x: quarry.position.x - p.x, y: quarry.position.y - p.y, z: quarry.position.z - p.z } : { x: 0, y: 0, z: 0 };
    const far = quarry ? size(to) : Infinity;
    if (this.plan === 'roam' && far < SIGHT) this.become('stalk');
    if (far > LOST && this.plan !== 'flee') this.become('roam');

    // Two dragons can turn after each other for ever. After a while it breaks off and comes in anew
    this.trying = this.plan === 'stalk' && senses.turn ? this.trying + (far < 160 ? dt : 0) : 0;
    if (this.trying > 7) this.become('peel');

    this.idle = senses.prey && !senses.turn && (this.plan === 'stalk' || this.plan === 'roam') ? this.idle + dt : 0;
    if (this.idle > BORED) this.become('raze');
    const { prey } = senses, down = prey && { x: prey.x - p.x, y: prey.y + 14 - p.y, z: prey.z - p.z }, drop = down ? size(down) : 0;
    this.prey = this.plan === 'raze' ? prey : undefined;
    this.scorching = this.plan === 'raze' && drop < SCORCH_AT;
    if (this.plan === 'raze' && (!down || drop < PULL_OUT || this.since > 16)) {
      if (down && drop < PULL_OUT) this.razed++;
      this.scorching = false;
      this.become('peel');
    }

    let pace = this.pace;
    if (this.plan === 'raze' && down) {
      Object.assign(way, down);
      pace = 44;
    } else if (this.plan === 'roam' || !quarry) {
      // Wide rounds about home, never quite level
      const out = { x: p.x - home.x, z: p.z - home.z }, r = Math.max(Math.hypot(out.x, out.z), 1), in_ = clamp((r - 230) / 160, -0.7, 1.6);
      way.x = (out.z / r) * side - (out.x / r) * in_;
      way.z = (-out.x / r) * side - (out.z / r) * in_;
      way.y = clamp((home.y + 45 * Math.sin(this.since * 0.21) - p.y) / 160, -0.35, 0.35);
      pace = 27;
    } else if (this.plan === 'flee' || this.plan === 'peel') {
      // Away to one side and up, looking over the shoulder
      const flat = Math.max(Math.hypot(to.x, to.z), 1), gone = this.plan === 'flee' ? 1 : 0.35;
      way.x = (to.z / flat) * side - (to.x / flat) * gone;
      way.z = (-to.x / flat) * side - (to.z / flat) * gone;
      way.y = this.plan === 'flee' ? 0.4 : clamp((quarry.position.y + 32 - p.y) / 70, -0.4, 0.5);
      pace = 60;
    } else {
      const v = quarry.velocity, quick = Math.max(size(v), 12);
      if (senses.turn || this.plan !== 'stalk') {
        // At where it will be by the time the flames get there
        const lead = clamp(far / 75, 0, 1.4);
        way.x = to.x + v.x * lead; way.y = to.y + v.y * lead + (this.plan === 'stalk' && far > 130 ? 16 : 0); way.z = to.z + v.z * lead;
        const ahead = (way.x * s.air.x + way.y * s.air.y + way.z * s.air.z) / (size(way) * Math.max(size(s.air), 1));
        if (this.plan === 'stalk' && far < TOO_NEAR) this.become('peel');
        else if (this.plan === 'stalk' && far < FIRE_AT && ahead > 0.93) this.become('warn');
        pace = clamp(quick + (far - 50) * 0.35, 24, 64);
      } else {
        // Beside and above, a little ahead: in the player's eye, ready to come in
        way.x = to.x + (v.z / quick) * side * 70 + (v.x / quick) * 60;
        way.z = to.z - (v.x / quick) * side * 70 + (v.z / quick) * 60;
        way.y = to.y + 26;
        pace = clamp(quick + (size(way) - 20) * 0.4, 22, 60);
      }
    }
    if (quarry && far < 45 && this.plan !== 'breathe' && this.plan !== 'reel') {
      // Give way before wings touch
      const l = Math.max(size(way), 1), room = ((45 - far) / 45) * 2.2 * l, f = Math.max(far, 1);
      way.x -= (to.x / f) * room; way.y += (to.y > 0 ? -0.6 : 0.6) * room; way.z -= (to.z / f) * room;
    }
    const long = Math.max(size(way), 1e-3);
    way.x /= long; way.y /= long; way.z /= long;
    if (p.y < FLOOR + 18) way.y = Math.max(way.y, (FLOOR + 18 - p.y) / 40);
    this.avoid(s, senses, dt);
    steer(s, this.dodging > 0 ? this.around : way, pace, this.pilot);
    if (this.plan === 'reel') Object.assign(this.pilot, { beat: 0, flare: 0.8, tuck: 0, pitch: -0.2 });
    return this.pilot;
  }

  /** Look where it is going a few times a second, and choose the clearest way past rock. */
  private avoid(s: FlightState, senses: Senses, dt: number): void {
    this.dodging -= dt;
    this.looked -= dt;
    if (this.looked > 0) return;
    this.looked = 0.16 + this.random() * 0.06;
    const { position: p, air } = s, { way, around, ahead } = this, reach = Math.max(size(air) * 2.3, 45);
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

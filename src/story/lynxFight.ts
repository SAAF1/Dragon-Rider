/**
 * Three Crag-Lynx against one torch, on a flat floor. Pure rules in metres and seconds: no rendering, no input.
 * They circle the egg, one at a time crouches as a warning, and then lunges at the egg or at Kael.
 * In the story they stay on the open side of the egg, and only the first comes at once: the others look on until it has been driven off.
 */
export interface Flat { x: number; z: number }
export type Mood = 'wait' | 'arrive' | 'watch' | 'circle' | 'crouch' | 'lunge' | 'recover' | 'stagger' | 'flee' | 'gone';

export const FIGHT = {
  /** Seconds before the first crouch, and between one attack and the next. */
  opening: 3.2,
  pause: [1.5, 2.6],
  ring: 6.2,
  prowl: 1.7,
  /** A lynx comes this close to its target before it crouches. */
  stalkTo: 4.4,
  stalk: 3.4,
  /** The warning. The very first one is longer. */
  crouch: 1.15,
  firstCrouch: 1.8,
  lunge: 9.5,
  recover: 1.3,
  stagger: 0.75,
  flee: 7,
  climb: 1.6,
  arrive: 0.9,
  /** Kael's swing: how far it reaches, how wide in radians to either side, and seconds from press to press. */
  reach: 2.9,
  arc: 1.25,
  swing: 0.55,
  /** Swings that drive one off. */
  hits: 2,
  burst: { reach: 6.5, arc: 0.95, reload: 18 },
  /** Kael turns to a lynx this near when swinging. */
  aim: 5,
  bodyWidth: 0.95,
  eggReach: 0.95,
  jostles: 3,
} as const;

export interface Lynx extends Flat {
  heading: number;
  mood: Mood;
  /** Seconds in this mood. */
  time: number;
  hits: number;
  target: 'egg' | 'kael';
  /** Metres run in this mood, for the gait. */
  run: number;
  /** Where it jumps down, and climbs away. */
  lair: Flat;
  /** Place on the ring round the egg, in radians, and which way round it goes. */
  angle: number;
  way: number;
  aim: Flat;
}

export interface Ground {
  /** Where they run to, if not to where they came from. */
  dens?: readonly Flat[];
  /** They keep within this many radians of +z as seen from the egg. */
  arc?: number;
  /** The brink: nobody goes further out than this z. */
  brink?: number;
  /** They only look on until begin() is called, and then come one first and the others after it. */
  patient?: boolean;
}

export interface FightEvents {
  landed?(lynx: Lynx): void;
  crouched?(lynx: Lynx): void;
  jostled?(count: number): void;
  knocked?(from: Lynx): void;
  hit?(lynx: Lynx): void;
  fled?(lynx: Lynx, count: number): void;
}

/** The share of an arrival after which its feet are down. */
export const LANDS = 0.75;

const away = (a: Flat, b: Flat) => Math.hypot(a.x - b.x, a.z - b.z);
const angleTo = (a: Flat, b: Flat) => Math.atan2(b.x - a.x, b.z - a.z);
const turned = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class LynxFight {
  readonly pack: Lynx[];
  jostles = 0;
  repelled = 0;
  /** 0 to 1: how full the torch's spark burst is. */
  charge = 1;
  private untilSwing = 0;
  private untilAttack: number = FIGHT.opening;
  private attacks = 0;

  constructor(
    private readonly egg: Flat, lairs: readonly Flat[], private readonly on: FightEvents = {},
    private readonly random: () => number = Math.random, private readonly ground: Ground = {},
  ) {
    this.patient = !!ground.patient;
    this.pack = lairs.map((lair, i) => ({
      x: lair.x, z: lair.z, heading: angleTo(lair, egg), mood: 'wait', time: -i * 0.55, hits: 0, target: 'egg', run: 0,
      lair, angle: angleTo(egg, lair), way: 1, aim: egg,
    }));
  }

  /** They only look on for now. */
  patient: boolean;

  /** Kael is ready: the first one comes. */
  begin(): void {
    this.patient = false;
    this.untilAttack = FIGHT.opening;
    const first = this.pack.find((l) => l.mood === 'watch');
    if (first) this.enter(first, 'circle');
  }

  get won(): boolean {
    return this.pack.every((l) => l.mood === 'gone');
  }

  get lost(): boolean {
    return this.jostles >= FIGHT.jostles;
  }

  get canSwing(): boolean {
    return this.untilSwing <= 0;
  }

  update(dt: number, kael: Flat): void {
    this.untilSwing -= dt;
    this.charge = Math.min(1, this.charge + dt / FIGHT.burst.reload);
    if (!this.patient) this.untilAttack -= dt;
    if (this.untilAttack <= 0) this.sendOne(kael);
    for (const lynx of this.pack) this.act(lynx, dt, kael);
  }

  /** The direction that a swing should take: at the nearest lynx, or wherever Kael looks. */
  aimFrom(kael: Flat, heading: number, reach: number = FIGHT.aim): number {
    const near = this.pack.filter((l) => this.touchable(l) && away(l, kael) < reach).sort((a, b) => away(a, kael) - away(b, kael))[0];
    return near ? angleTo(kael, near) : heading;
  }

  /** Swing the torch. Returns false while the last swing is still going on. */
  swing(): boolean {
    if (!this.canSwing) return false;
    this.untilSwing = FIGHT.swing;
    return true;
  }

  /** The flame passes: everything in its arc is hit. */
  strike(kael: Flat, heading: number): number {
    const struck = this.within(kael, heading, FIGHT.reach, FIGHT.arc).filter((l) => l.mood !== 'stagger');
    for (const lynx of struck) {
      if (++lynx.hits >= FIGHT.hits) this.driveOff(lynx);
      else {
        this.enter(lynx, 'stagger');
        this.on.hit?.(lynx);
      }
    }
    return struck.length;
  }

  /** Throw sparks: everything in front runs at once. Returns false if the torch is not ready. */
  burst(kael: Flat, heading: number): boolean {
    if (this.charge < 1) return false;
    this.charge = 0;
    for (const lynx of this.within(kael, heading, FIGHT.burst.reach, FIGHT.burst.arc)) this.driveOff(lynx);
    return true;
  }

  private touchable(l: Lynx): boolean {
    return l.mood !== 'wait' && l.mood !== 'flee' && l.mood !== 'gone';
  }

  private within(kael: Flat, heading: number, reach: number, arc: number): Lynx[] {
    return this.pack.filter((l) => {
      const d = away(l, kael);
      // Right beside Kael the direction means little
      return this.touchable(l) && d < reach && (d < 1.2 || Math.abs(turned(angleTo(kael, l) - heading)) < arc);
    });
  }

  private driveOff(lynx: Lynx): void {
    const { dens } = this.ground;
    if (dens) lynx.lair = [...dens].sort((a, b) => away(a, lynx) - away(b, lynx))[0]!;
    this.enter(lynx, 'flee');
    this.repelled++;
    // The others have seen enough
    for (const other of this.pack) if (other.mood === 'watch') this.enter(other, 'circle');
    this.on.fled?.(lynx, this.repelled);
    this.untilAttack = Math.max(this.untilAttack, FIGHT.pause[1]);
  }

  private enter(lynx: Lynx, mood: Mood): void {
    lynx.mood = mood;
    lynx.time = lynx.run = 0;
  }

  /** One at a time. Whoever has waited longest on the ring goes next. */
  private sendOne(kael: Flat): void {
    if (this.pack.some((l) => l.mood === 'crouch' || l.mood === 'lunge')) return;
    const next = this.pack.filter((l) => l.mood === 'circle').sort((a, b) => b.time - a.time)[0];
    if (!next) return;
    // The first goes for the egg, so that the player learns what is at stake
    next.target = this.attacks > 0 && this.random() < 0.35 ? 'kael' : 'egg';
    const goal = next.target === 'egg' ? this.egg : kael;
    if (this.creep(next, goal)) return;
    this.enter(next, 'crouch');
    next.aim = { x: goal.x, z: goal.z };
    this.attacks++;
    this.on.crouched?.(next);
    // The next one waits until this attack is over
    this.untilAttack = FIGHT.crouch + FIGHT.recover + this.between();
  }

  private between(): number {
    const [low, high] = FIGHT.pause;
    return low + (high - low) * this.random();
  }

  /** Slink nearer. Returns false when near enough. */
  private creep(lynx: Lynx, goal: Flat): boolean {
    return away(lynx, goal) > FIGHT.stalkTo + 0.3;
  }

  private act(l: Lynx, dt: number, kael: Flat): void {
    l.time += dt;
    const { egg } = this;
    const go = (heading: number, pace: number, turn = 6) => {
      l.heading += turned(heading - l.heading) * (1 - Math.exp(-turn * dt));
      l.x += Math.sin(heading) * pace * dt; l.z = Math.min(l.z + Math.cos(heading) * pace * dt, this.ground.brink ?? Infinity);
      l.run += pace * dt;
    };
    switch (l.mood) {
      case 'wait':
        if (l.time >= 0) this.enter(l, 'arrive');
        break;
      case 'arrive':
        if (l.time >= FIGHT.arrive * LANDS && l.time - dt < FIGHT.arrive * LANDS) this.on.landed?.(l);
        if (l.time > FIGHT.arrive) this.enter(l, this.ground.patient && !this.repelled && (this.patient || l !== this.pack[0]) ? 'watch' : 'circle');
        break;
      case 'watch':
        l.heading += turned(angleTo(l, egg) - l.heading) * (1 - Math.exp(-3 * dt));
        break;
      case 'circle': {
        const stalking = this.untilAttack < 1 && !this.pack.some((o) => o !== l && (o.mood === 'crouch' || o.mood === 'lunge' || (o.mood === 'circle' && o.time > l.time)));
        l.angle = turned(l.angle + l.way * (FIGHT.prowl / FIGHT.ring) * dt);
        // Back and forth on the open side
        const { arc = Infinity, brink = Infinity } = this.ground;
        if (Math.abs(l.angle) > arc) l.way = -Math.sign(l.angle);
        if (Math.abs(l.angle) > arc + 0.3) l.angle = Math.sign(l.angle) * arc;
        const ring = stalking ? FIGHT.stalkTo - 0.1 : FIGHT.ring;
        const goal = { x: egg.x + Math.sin(l.angle) * ring, z: egg.z + Math.cos(l.angle) * ring };
        // Keep out of the torch's way
        const d = away(l, kael);
        if (d < 3.6 && !stalking) {
          const from = angleTo(kael, l);
          goal.x += Math.sin(from) * 2; goal.z += Math.cos(from) * 2;
        }
        goal.z = Math.min(goal.z, brink);
        const gap = away(l, goal);
        const pace = Math.min(stalking ? FIGHT.stalk : FIGHT.prowl + gap * 0.9, 4, gap / dt);
        if (gap > 0.05) go(angleTo(l, goal), pace);
        break;
      }
      case 'crouch': {
        const goal = l.target === 'egg' ? egg : kael;
        l.heading += turned(angleTo(l, goal) - l.heading) * (1 - Math.exp(-7 * dt));
        if (l.time < (this.attacks === 1 ? FIGHT.firstCrouch : FIGHT.crouch)) break;
        l.aim = { x: goal.x, z: goal.z };
        l.heading = angleTo(l, goal);
        this.enter(l, 'lunge');
        break;
      }
      case 'lunge': {
        go(l.heading, FIGHT.lunge);
        if (away(l, kael) < FIGHT.bodyWidth) {
          this.on.knocked?.(l);
          this.enter(l, 'recover');
        } else if (l.target === 'egg' && away(l, egg) < FIGHT.eggReach) {
          this.jostles++;
          this.on.jostled?.(this.jostles);
          this.enter(l, 'recover');
        } else if (l.run > FIGHT.stalkTo + 1.6) this.enter(l, 'recover');
        break;
      }
      case 'recover': {
        // Gather its feet, still close by: the best moment to swing
        if (l.time > FIGHT.recover) this.enter(l, 'circle');
        l.angle = angleTo(egg, l);
        break;
      }
      case 'stagger': {
        const from = angleTo(kael, l);
        const pace = 7.5 * Math.max(0, 1 - l.time / FIGHT.stagger);
        l.x += Math.sin(from) * pace * dt; l.z = Math.min(l.z + Math.cos(from) * pace * dt, this.ground.brink ?? Infinity);
        l.angle = angleTo(egg, l);
        if (l.time > FIGHT.stagger) this.enter(l, 'circle');
        break;
      }
      case 'flee':
        if (l.run >= 0 && away(l, l.lair) > 0.4) {
          go(angleTo(l, l.lair), Math.min(FIGHT.flee, away(l, l.lair) / dt), 14);
          l.time = 0; // the climb starts at the wall
        } else if (l.time > FIGHT.climb) this.enter(l, 'gone');
        break;
      case 'gone':
        break;
    }
  }
}

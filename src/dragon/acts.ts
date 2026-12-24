import { Spring } from './spring';

/**
 * Moves with a beginning and an end: a claw strike, a breath, the wing-gust roll. Each is a row of moments that say
 * where parts of the body want to be. Springs carry the body from one to the next, so a move can start, be cut short
 * by a hit or run into another at any time, and the body always goes on from wherever it is and however fast it moves.
 */
export type Act = 'strike' | 'breath' | 'gust' | 'ember' | 'blow' | 'roar' | 'drink' | 'gather' | 'bellow' | 'sweep_left' | 'sweep_right' | 'slam' | 'lash_left' | 'lash_right';

/** Every part that a move can use. 0 is the normal flight pose. */
export interface Limbs {
  /** 1 draws the neck back into an S, -1 throws the head forwards. */
  coil: number;
  jaw: number;
  /** 1 swings the forelegs out in front, -1 cocks them back. */
  reach: number;
  /** 1 lifts both wings high, -1 drives them down. */
  raise: number;
  /** 0..1: how far the wings fold. */
  fold: number;
  /** Degrees that the nose tips up. */
  tip: number;
  /** 1 turns the neck and head as far as they go to the left, -1 to the right. */
  sweep: number;
  /** 1 swings the tail out to the left, -1 to the right. It runs down the tail like a whip. */
  tail: number;
}
interface Moment { lasts: number; to: Partial<Limbs> }

/** The sweep of a breath: draw back to one side, then rake across to the other while it burns. */
const rake = (side: 1 | -1): Moment[] => [
  { lasts: 0.55, to: { coil: 1.15, jaw: 0.25, raise: 0.55, tip: 7, sweep: 0.9 * side } },
  { lasts: 0.2, to: { coil: -0.45, jaw: 1, raise: 0.1, tip: -2, sweep: 1.05 * side } },
  { lasts: 0.5, to: { coil: -0.6, jaw: 1, raise: -0.1, tip: -4, sweep: 0.1 * side } },
  { lasts: 0.55, to: { coil: -0.55, jaw: 1, raise: -0.1, tip: -4, sweep: -1.05 * side } },
  { lasts: 0.25, to: { coil: 0.1, jaw: 0.35, sweep: -0.6 * side } },
];

/** The tail goes out to one side, and then all of it comes across. */
const whip = (side: 1 | -1): Moment[] => [
  { lasts: 0.4, to: { tail: 1.1 * side, coil: 0.5, tip: -5, sweep: 0.3 * side } },
  { lasts: 0.38, to: { tail: -1.7 * side, coil: 0.3, jaw: 0.5, tip: 6, raise: 0.3, sweep: 0.55 * side } },
  { lasts: 0.3, to: { tail: -0.5 * side } },
];

export const ACTS: Record<Act, Moment[]> = {
  strike: [
    { lasts: 0.3, to: { coil: 1.1, reach: -0.5, raise: 1.1, tip: -8 } },
    { lasts: 0.26, to: { coil: -1.1, jaw: 1, reach: 1.15, raise: -0.8, tip: 24 } },
    { lasts: 0.26, to: { coil: -0.5, jaw: 0.35, reach: 0.8, raise: -0.3, tip: 14 } },
  ],
  breath: [
    { lasts: 0.32, to: { coil: 0.9, jaw: 0.1, reach: -0.2, raise: 0.35, tip: 7 } },
    { lasts: 0.85, to: { coil: -0.75, jaw: 0.85, raise: -0.15, tip: -3 } },
  ],
  // One bolt: the head snaps forwards
  ember: [
    { lasts: 0.07, to: { coil: 0.55, jaw: 0.3 } },
    { lasts: 0.2, to: { coil: -0.85, jaw: 0.9 } },
  ],
  // As long as flame pours out: begin it anew in every frame
  blow: [{ lasts: 0.2, to: { coil: -0.75, jaw: 1, raise: -0.1 } }],
  // Wings thrown wide open to the storm and the head up. Begun anew for as long as Vael drinks
  drink: [{ lasts: 0.3, to: { coil: 0.7, jaw: 0.45, reach: -0.35, raise: 0.42, tip: 7 } }],
  // The moment before Tempest-Fire: everything draws together
  gather: [{ lasts: 0.2, to: { coil: 1.1, jaw: 0.25, raise: 0.5, reach: -0.3 } }],
  // The warning before a breath: the head drawn back, the throat open
  roar: [
    { lasts: 0.55, to: { coil: 1, jaw: 0.9, reach: 0.3, raise: 0.5, tip: 10 } },
    { lasts: 0.4, to: { coil: 1.2, jaw: 0.35, reach: 0.3, raise: 0.3, tip: 7 } },
  ],
  // Ignis-Maw only. Its body lives slower, so all of these last nearly twice as long as they say: see FlyingBody
  bellow: [
    { lasts: 0.45, to: { coil: 1.1, jaw: 0.15, reach: -0.2, raise: 0.4, tip: 4 } },
    { lasts: 0.2, to: { coil: 0.2, jaw: 1, reach: 0.7, raise: 0.9, tip: 14 } },
    { lasts: 1.05, to: { coil: -0.35, jaw: 1.12, reach: 0.9, raise: 0.75, tip: 16, sweep: 0.12 } },
    { lasts: 0.3, to: { coil: 0.1, jaw: 0.4, reach: 0.3, raise: 0.2, tip: 6 } },
  ],
  sweep_left: rake(1),
  sweep_right: rake(-1),
  lash_left: whip(1),
  lash_right: whip(-1),
  // Both wings go up, hang there for a breath, and come down on whoever is in front
  slam: [
    { lasts: 0.5, to: { coil: 0.9, jaw: 0.2, reach: -0.3, raise: 1.9, tip: 20 } },
    { lasts: 0.14, to: { coil: 1, jaw: 0.5, reach: 0.2, raise: 2.1, tip: 24 } },
    { lasts: 0.2, to: { coil: 0.2, jaw: 0.8, reach: 0.6, raise: 0.5, tip: 8 } },
    { lasts: 0.34, to: { coil: -0.5, jaw: 0.9, reach: 0.9, raise: -2.2, tip: -10 } },
    { lasts: 0.35, to: { coil: -0.2, jaw: 0.4, reach: 0.4, raise: -1.1, tip: -4 } },
  ],
  gust: [
    { lasts: 0.14, to: { coil: 0.35, raise: 0.6 } },
    { lasts: 0.44, to: { coil: 0.5, fold: 0.62 } },
    { lasts: 0.24, to: { coil: -0.2, raise: -0.9, reach: 0.4 } },
  ],
};

const REST: Limbs = { coil: 0, jaw: 0, reach: 0, raise: 0, fold: 0, tip: 0, sweep: 0, tail: 0 };
/** How long a move lasts for a body as quick as Vael's, in seconds. */
export const lengthOf = (act: Act): number => ACTS[act].reduce((sum, { lasts }) => sum + lasts, 0);
/** How quickly a muscle comes to full pull, per second. */
const MUSCLE = 20;
const PARTS = Object.keys(REST) as (keyof Limbs)[];

export class Acting {
  readonly limbs: Limbs = { ...REST };
  private readonly aims: Limbs = { ...REST };
  private readonly springs: Record<keyof Limbs, Spring> = {
    coil: new Spring(15, 0.8), jaw: new Spring(22, 0.9), reach: new Spring(14, 0.75),
    raise: new Spring(13, 0.8), fold: new Spring(15, 0.95), tip: new Spring(11, 0.85), sweep: new Spring(9, 0.8), tail: new Spring(11, 0.7),
  };
  private act?: Moment[];
  private since = 0;

  start(act: Act): void {
    this.act = ACTS[act];
    this.since = 0;
  }

  stop(): void {
    this.act = undefined;
  }

  /** Whether a move is under way. */
  get busy(): boolean {
    return !!this.act;
  }

  update(dt: number): Limbs {
    this.since += dt;
    let end = 0;
    const now = this.act?.find(({ lasts }) => this.since < (end += lasts));
    if (!now) this.act = undefined;
    // Muscles take a moment to pull, so the goal itself slides over instead of switching
    const pull = 1 - Math.exp(-MUSCLE * dt);
    for (const part of PARTS) {
      this.aims[part] += ((now?.to[part] ?? 0) - this.aims[part]) * pull;
      this.limbs[part] = this.springs[part].toward(this.aims[part], dt);
    }
    return this.limbs;
  }
}

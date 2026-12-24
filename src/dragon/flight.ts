import { Acting, type Act } from './acts';
import { Spring } from './spring';

/** Bone turns in degrees about the dragon's own axes: x to its left, y up, z forwards. */
export type Turns = Record<string, [x: number, y: number, z: number]>;

const TAU = Math.PI * 2;
const SIDES = [['_L', 1], ['_R', -1]] as const;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Reuses what an earlier frame left in turns, so a flying dragon creates nothing per frame. */
function put(turns: Turns, name: string, x: number, y: number, z: number): void {
  const old = turns[name];
  if (!old) turns[name] = [x, y, z];
  else [old[0], old[1], old[2]] = [x, y, z];
}

function add(turns: Turns, name: string, x: number, y: number, z: number): void {
  const old = turns[name];
  if (!old) return;
  old[0] += x; old[1] += y; old[2] += z;
}

/** The same movement on both wings or both legs. */
function pair(turns: Turns, name: string, x: number, y: number, z: number): void {
  put(turns, `${name}_L`, x, y, z);
  put(turns, `${name}_R`, x, -y, -z);
}

export interface FlightPose {
  /** Where in the wingbeat, 0..1: 0 is wings at the top, about 0.55 the bottom. */
  beat: number;
  /** 0 glides on still wings, 1 beats at full strength. */
  effort: number;
  time: number;
}

/** Degrees about the vertical and about the length of the body that fold a wing: the arm goes back, the forearm forwards and the hand back over it. */
const FOLD = { wing_shoulder: [34, -2], wing_elbow: [-58, -6], wing_wrist: [92, -4] } as const;
const closeFinger = (i: number) => (3 - i) * 13;

/**
 * Wings, legs, neck and tail in flight. The downstroke is slower than the upstroke, on which the wings fold a little
 * to shed air, and each joint follows the one before it, as in plate 15.
 */
export function flightPose({ beat, effort, time }: FlightPose, turns: Turns = {}): Turns {
  const phase = beat - Math.floor(beat);
  // Stretch the downstroke over 55% of the beat
  const stroke = phase < 0.55 ? (phase / 0.55) * 0.5 : 0.5 + ((phase - 0.55) / 0.45) * 0.5;
  const swing = (lag: number) => Math.cos((stroke - lag) * TAU);
  const upstroke = Math.max(0, -Math.sin((stroke - 0.03) * TAU)) * effort;

  const shed = 0.34 * upstroke;
  const wing = (name: keyof typeof FOLD, up: number) => pair(turns, name, 0, FOLD[name][0] * shed, up + FOLD[name][1] * shed);
  wing('wing_shoulder', mix(9, 8 + 40 * swing(0), effort));
  wing('wing_elbow', mix(-3, 4 + 15 * swing(0.09), effort));
  wing('wing_wrist', mix(-3, -2 + 13 * swing(0.16), effort));
  for (let i = 1; i <= 5; i++) pair(turns, `wing_finger_${i}`, 0, closeFinger(i) * shed, mix(0, 6 * swing(0.24) * (1 - i * 0.1), effort));

  const sway = (rate: number, lag: number) => Math.sin(time * rate - lag);
  put(turns, 'jaw', -3.5, 0, 0); // sculpted slightly open
  for (let i = 1; i <= 4; i++) put(turns, `neck_0${i}`, 3.5 - 1.5 * effort * swing(0.1), 1.5 * sway(0.7, i * 0.3), 0);
  put(turns, 'head', -9 + 4 * effort * swing(0.15), 2 * sway(0.7, 1.6), 0);
  for (let i = 1; i <= 8; i++) put(turns, `tail_0${i}`, TAIL_CURVE[i - 1]! + 1.6 * effort * swing(0.2 + i * 0.06), 3.2 * sway(1.1, i * 0.55), 0);
  for (const [side, sign] of SIDES) legPose(turns, side, sign, sweptAt(steadyMotion().speed), 0, 0, legRock(side, beat, effort, time));
  return turns;
}

/**
 * Degrees about the x axis, shoulder or hip first. Folded: forearms under the chest, claws curled, hind legs hanging back. Swept: all four
 * stretched back along the body, soles up. Landing: reaching for the ground ahead, toes lifted and spread.
 */
const LEGS = {
  leg_front: { bones: ['leg_front', 'leg_front_lower', 'leg_front_foot'], folded: [58, -98, 122], swept: [68, 14, 62], landing: [-18, -20, 6] },
  leg_rear: { bones: ['leg_rear', 'leg_rear_lower', 'leg_rear_hock', 'leg_rear_foot'], folded: [60, -2, 20, 48], swept: [74, -4, 24, 58], landing: [-20, -14, 14, -4] },
} as const;

/** One side's legs. swept: 0 folded to 1 streamlined. front and rear: 0 in flight to 1 reaching for the ground. */
function legPose(turns: Turns, side: '_L' | '_R', sign: 1 | -1, swept: number, front: number, rear: number, rock: number): void {
  for (const [leg, down] of [[LEGS.leg_front, front], [LEGS.leg_rear, rear]] as const) {
    leg.bones.forEach((bone, i) => put(turns, bone + side, mix(mix(leg.folded[i]!, leg.swept[i]!, swept), leg.landing[i]!, down), 0, i ? 0 : sign * mix(4, 9, down)));
  }
  add(turns, `leg_front${side}`, rock, 0, 0);
  add(turns, `leg_front_foot${side}`, rock * 1.6, 0, 0);
  add(turns, `leg_rear${side}`, rock * 0.7, 0, 0);
  add(turns, `leg_rear_hock${side}`, rock, 0, 0);
}

/** The wind presses the legs back against the body as it grows. */
const sweptAt = (speed: number) => Math.min(Math.max((speed - 17) / 17, 0), 1);
/** Legs are heavy, so the beat rocks them, and the two sides never move quite alike. */
const legRock = (side: '_L' | '_R', beat: number, effort: number, time: number) => Math.sin((beat - Math.floor(beat) - 0.12) * TAU) * 3.2 * effort + Math.sin(time * 0.9 + (side === '_L' ? 0 : 1.7)) * 1.6;

const TAIL = 8;
/** Down from the hips, level, and up again at the fin, as on plate 1. Positive raises the tip. */
const TAIL_CURVE = [-3, -1, 2, 4, 5, 5, 4, 3];

/** What the flight model adds to the pose. Angles and rates in degrees. */
export interface FlightMotion extends FlightPose {
  /** 0..1: wings folded back for a dive, or spread and cupped to brake. */
  tuck: number;
  flare: number;
  /** Lift in multiples of the dragon's weight: it bends the wings up. */
  load: number;
  /** Metres per second. */
  speed: number;
  /** Right wing down, and how fast it goes down. */
  bank: number;
  roll: number;
  /** -1..1: how much further the dragon still means to roll to the right. The wings twist to bring it about. */
  warp: number;
  /** How fast the body turns: right and up are positive. */
  turnRate: number;
  climbRate: number;
  /** -1..1: where the rider wants to go. The eyes are there first. */
  wishRoll: number;
  wishPitch: number;
  /** Degrees to the right and up that the head is turned to look at something, from where the body points. */
  gaze?: { side: number; up: number } | undefined;
}
export const steadyMotion = (): FlightMotion => ({
  beat: 0, effort: 0, time: 0, tuck: 0, flare: 0, load: 1, speed: 20, bank: 0, roll: 0, warp: 0, turnRate: 0, climbRate: 0, wishRoll: 0, wishPitch: 0,
});

/** v above 0 and 0 below, without a corner between them. */
const onlyUp = (v: number) => (v > 0 ? (v * v) / (v + 0.3) : 0);
const limit = (v: number, most: number) => Math.max(-most, Math.min(most, v));
const TAIL_BONES = Array.from({ length: TAIL }, (_, i) => `tail_0${i + 1}`);
/** Folding starts at the hand and ends at the shoulder; opening starts at the shoulder and the hand snaps out last. */
const JOINTS = [
  { bones: ['wing_shoulder'], closing: 9, opening: 16 },
  { bones: ['wing_elbow'], closing: 12, opening: 13.5 },
  { bones: ['wing_wrist'], closing: 15, opening: 11 },
  { bones: ['wing_finger_1', 'wing_finger_2', 'wing_finger_3', 'wing_finger_4', 'wing_finger_5'], closing: 17, opening: 9.5 },
] as const;
/** Degrees that each part of the neck, base first and the head last, bends when it is drawn back and when it is thrown forwards. */
const DRAWN = [-20, -14, 12, 18, 8] as const;
const THROWN = [-9, -7, -3, 4, 12] as const;
/** The same for turning to one side: most of it at the top. */
const SWEPT = [6, 9, 12, 13, 15] as const;
/** Seconds that a struck wing stays crumpled before it opens again. */
const CRUMPLED = 0.16;

/** One wing: how far each joint is folded, and what a blow does to it. */
class Wing {
  readonly fold = JOINTS.map(() => new Spring(12, 0.82));
  readonly thrown = new Spring(8, 0.45);
  /** Push from a blow that has not reached the wing yet. */
  flung = 0;
  hurt = 0;
  hurtFor = 0;
}

/** How a body carries itself. */
export interface Build {
  /** How much slower than Vael it answers to anything. The head still leads. */
  weight: number;
  /** Degrees that the jaw drops when the mouth is wide open. */
  gape: number;
  /** Degrees that the jaw hangs open at rest, on top of what Vael's does. */
  hang?: number;
}
/** What a dragon feels, 0..1 each. */
export interface Mood {
  /** Too worn out to beat its wings: it hangs from them, head and tail low, mouth open for air. */
  tired: number;
  /** The rage has gone: slow, wide, even beats and a bowed head. */
  calm: number;
}
/** Panting, in breaths per second. */
const PANT = 0.75;

/**
 * The pose in free flight. Everything that can change passes through a spring, so any move runs into any other without
 * a jerk. In a turn the eyes go first, then the wings twist, the body rolls, and each tail bone follows the one before it.
 */
export class FlyingBody {
  readonly turns: Turns = {};
  /** Set these at any time: the body takes a while to follow. */
  readonly mood: Mood = { tired: 0, calm: 0 };
  /** How the whole body is thrown about on top of its path, in degrees about its own axes. */
  readonly lean = { x: 0, y: 0, z: 0 };
  private readonly acting = new Acting();
  private readonly wings = [new Wing(), new Wing()] as const;
  private readonly effort = new Spring(13);
  private readonly brake = new Spring(12, 0.8);
  /** The legs swing down after the wings have opened. */
  private readonly legs = new Spring(7.5, 0.7);
  private readonly sweep = new Spring(3.5, 0.9);
  private readonly flex = new Spring(12, 0.5);
  private readonly warp = new Spring(15, 0.8);
  private readonly look = new Spring(9, 0.9);
  private readonly nod = new Spring(9, 0.9);
  private readonly gazeSide = new Spring(8, 0.95);
  private readonly gazeUp = new Spring(8, 0.95);
  /** The neck after a blow, base first: sideways, and up. */
  private readonly whip = [12, 10.5, 9, 8, 7.5].map((rate) => [new Spring(rate, 0.32), new Spring(rate, 0.38)] as const);
  /** What is left of the latest blows. It passes into the body within a few pictures, as flesh gives before bones move. */
  private readonly blow = { x: 0, y: 0, z: 0, size: 0 };
  /** 1 when struck, fading: until it clears, the eyes do not lead. */
  private daze = 0;
  private readonly cry = new Spring(11, 0.7);
  private readonly jolt = { x: new Spring(9, 0.42), y: new Spring(8, 0.42), z: new Spring(9, 0.4) };
  /** Turn, climb and roll as each tail bone feels them, base first. */
  private readonly swayed = Array.from({ length: TAIL }, () => new Spring(15, 0.75));
  private readonly dipped = Array.from({ length: TAIL }, () => new Spring(15, 0.75));
  private readonly twisted = Array.from({ length: TAIL }, () => new Spring(15, 0.75));
  private readonly beating: FlightPose = { beat: 0, effort: 0, time: 0 };
  private readonly tiring = new Spring(2.2);
  private readonly calming = new Spring(1.6);
  private started = false;

  constructor(private readonly build: Build = { weight: 1, gape: 27 }) {}

  /** Whether a move is under way. */
  get busy(): boolean {
    return this.acting.busy;
  }

  /** Begin a move. It takes over from whatever the body is doing. */
  act(act: Act): void {
    this.acting.start(act);
  }

  /**
   * Take a blow. x, y and z are the way it pushes the body, about the dragon's own axes, together 1 long.
   * strength runs from 0 to 1. Whatever move was under way is lost.
   */
  hit(x: number, y: number, z: number, strength: number): void {
    this.acting.stop();
    this.daze = Math.max(this.daze, Math.min(1, strength * 1.3));
    // The body is thrown away from the blow and the head and tail stay behind, so both bend towards it
    const { blow } = this;
    blow.x += x * strength; blow.y += y * strength; blow.z += z * strength; blow.size += strength;
    this.wings.forEach((wing, i) => {
      const struck = Math.max(0, -x * SIDES[i]![1]);
      wing.hurt = Math.max(wing.hurt, strength * (0.12 + 0.7 * struck));
      wing.hurtFor = CRUMPLED + strength * 0.12;
      // The other wing is flung up to catch the fall
      wing.flung += strength * (struck > 0.3 ? -60 : 190);
    });
  }

  /** Pass a share of the latest blow into the springs of the neck, tail, wings and trunk. */
  private absorb(share: number): void {
    const { blow } = this;
    if (blow.size > 1e-4) {
      const [x, y, z] = [blow.x * share, blow.y * share, blow.z * share];
      this.whip.forEach(([side, up], i) => {
        side.speed -= x * (190 + i * 25);
        up.speed += (y - Math.abs(z) * 0.4) * 115;
      });
      this.swayed[0]!.speed += x * 1500;
      this.dipped[0]!.speed += y * 1100;
      this.jolt.z.speed -= x * 230;
      this.jolt.y.speed += x * 95;
      this.jolt.x.speed -= (z + y * 0.5) * 130;
      this.cry.speed += blow.size * share * 340;
      const left = 1 - share;
      blow.x *= left; blow.y *= left; blow.z *= left; blow.size *= left;
    }
    for (const wing of this.wings) {
      wing.thrown.speed += wing.flung * share;
      wing.flung *= 1 - share;
    }
  }

  update(motion: FlightMotion, passed: number): Turns {
    const { turns, beating, build: { weight, gape, hang = 0 } } = this;
    // A heavy body is the same body with slower time: every spring in it, and every move
    const dt = passed / weight;
    const { bank, roll } = motion;
    if (!this.started) {
      this.started = true;
      this.effort.settle(motion.effort);
      this.brake.settle(motion.flare);
      this.legs.settle(motion.flare);
      this.sweep.settle(Math.max(sweptAt(motion.speed), motion.tuck));
      this.flex.settle(limit(motion.load - 1, 2.4));
      for (const wing of this.wings) for (const joint of wing.fold) joint.settle(motion.tuck);
    }
    this.absorb(1 - Math.exp(-24 * dt));
    const limbs = this.acting.update(dt);
    const tired = this.tiring.toward(this.mood.tired, passed), calm = this.calming.toward(this.mood.calm, passed);
    beating.beat = motion.beat;
    beating.time = motion.time / weight;
    beating.effort = this.effort.toward(motion.effort * (1 - 0.6 * tired) * (1 - 0.35 * calm), dt) * (1 - 0.7 * limbs.fold) * (1 - 0.45 * Math.min(Math.abs(limbs.raise), 1));
    flightPose(beating, turns);

    const flare = this.brake.toward(motion.flare, dt), legs = this.legs.toward(motion.flare, dt);
    const swept = this.sweep.toward(Math.max(sweptAt(motion.speed), motion.tuck), dt);
    const bend = this.flex.toward(limit(motion.load - 1, 2.4), dt), warp = this.warp.toward(motion.warp, dt);
    for (const [w, [side, sign]] of SIDES.entries()) {
      const wing = this.wings[w]!;
      wing.hurtFor -= dt;
      if (wing.hurtFor <= 0) wing.hurt = 0;
      // The wing on the inside of a turn is held a little shorter than the other
      const inside = Math.max(0, bank * -sign) / 64;
      const goal = Math.max(motion.tuck, limbs.fold, wing.hurt, inside * 0.14 * (1 - motion.flare));
      for (const [j, { bones, closing, opening }] of JOINTS.entries()) {
        const spring = wing.fold[j]!;
        const fold = spring.toward(goal, dt, goal > spring.value ? closing : opening), open = 1 - fold;
        bones.forEach((bone, i) => {
          const [y, z] = j < 3 ? FOLD[bone as keyof typeof FOLD] : [closeFinger(i + 1), -1];
          const t = turns[bone + side]!;
          t[0] *= open; t[1] = t[1] * open + sign * y * fold; t[2] = t[2] * open + sign * z * fold;
        });
      }
      const open = Math.max(0, 1 - wing.fold[0]!.value);

      // Hard lift bends the wings up towards the tips, and rolling drags the tips behind. A flare lifts the wings,
      // tips them back and drops the legs.
      const drag = limit(roll, 260) * -sign * 0.026;
      const thrown = wing.thrown.toward(0, dt);
      const twist = warp * -sign * 11 * open;
      add(turns, `wing_shoulder${side}`, -16 * flare + twist, sign * -10 * flare, sign * ((bend * 4 + drag) * open + flare * 10 + limbs.raise * 26 + thrown));
      add(turns, `wing_elbow${side}`, twist * 0.4, 0, sign * (drag * open + limbs.raise * 7 + thrown * 0.4));
      add(turns, `wing_wrist${side}`, twist * 0.5, 0, sign * ((bend * 3.5 + drag) * open + limbs.raise * 5));
      for (let i = 1; i <= 5; i++) add(turns, `wing_finger_${i}${side}`, 0, 0, sign * bend * 2 * open);
      const grab = Math.min(onlyUp(limbs.reach), 1);
      const front = legs + (1 - legs) * grab * 0.4, rock = legRock(side, motion.beat, beating.effort, motion.time) * (1 - legs * 0.6);
      legPose(turns, side, sign, swept, front, legs + (1 - legs) * grab * 0.25, rock);
      // A turn swings them outwards
      const swing = limit(roll, 200) * -0.025 + limit(motion.turnRate, 60) * 0.05;
      add(turns, `leg_front${side}`, -24 * limbs.reach, 0, swing);
      add(turns, `leg_rear${side}`, 0, 0, swing * 0.8);
    }

    // Turning right is towards -x, which is a negative turn about the vertical; looking up is one about x
    this.daze *= Math.exp(-3 * dt);
    const awake = 1 - this.daze;
    // The head of a heavy dragon still turns first, long before the rest of it can
    const quick = passed / Math.sqrt(weight), lead = Math.sqrt(weight);
    const look = this.look.toward(limit((motion.turnRate + motion.wishRoll * 28) * lead, 68) * awake, quick);
    const nod = this.nod.toward(limit((motion.climbRate + motion.wishPitch * 18) * lead, 58) * awake, quick);
    const aside = this.gazeSide.toward(limit(motion.gaze?.side ?? 0, 126) * awake, quick), above = this.gazeUp.toward(limit(motion.gaze?.up ?? 0, 60) * awake, quick);
    // The head stays closer to level than the body does, as a bird's
    const level = limit(bank, 70) * -0.1, free = 1 - Math.min(Math.abs(aside) / 60, 1);
    for (let i = 0; i < 5; i++) {
      const [side, up] = this.whip[i]!;
      const [x, y] = [-up.toward(0, dt), side.toward(0, dt)];
      // Drawing back bends the base of the neck up and the top down; a lunge straightens it
      const curl = onlyUp(limbs.coil) * DRAWN[i]! + onlyUp(-limbs.coil) * THROWN[i]!;
      if (i < 4) add(turns, `neck_0${i + 1}`, -nod * 0.09 - above * 0.18 + flare * 5 - motion.tuck * 2.5 + curl + x, -look * 0.13 * free - aside * 0.2 + y + limbs.sweep * SWEPT[i]!, level);
      else add(turns, 'head', -nod * 0.08 - above * 0.18 + flare * 6 + motion.tuck * 7 + curl + x, -look * 0.14 * free - aside * 0.2 + y + limbs.sweep * SWEPT[i]!, level * 1.5);
    }
    add(turns, 'jaw', hang + limbs.jaw * gape + onlyUp(this.cry.toward(0, dt) / 20) * 20, 0, 0);
    if (tired > 1e-3 || calm > 1e-3) this.carry(motion.time, tired, calm);

    let [sway, dip, spin] = [limit(motion.turnRate, 70) + limbs.tail * 130, limit(motion.climbRate, 60), limit(roll, 300)];
    for (let i = 0; i < TAIL; i++) {
      sway = this.swayed[i]!.toward(sway, dt);
      dip = this.dipped[i]!.toward(dip, dt);
      spin = this.twisted[i]!.toward(spin, dt);
      // The tail trails along the arc that the body has just flown, so it bends the same way as the neck
      add(turns, TAIL_BONES[i]!, dip * 0.075 + flare * -2 + motion.tuck * 1.5, sway * 0.1, spin * -0.02);
    }

    this.lean.x = this.jolt.x.toward(0, dt) + limbs.tip - 2.5 * calm;
    this.lean.y = this.jolt.y.toward(0, dt);
    this.lean.z = this.jolt.z.toward(0, dt);
    return turns;
  }

  /** What the mood does to the whole body. */
  private carry(time: number, tired: number, calm: number): void {
    const { turns } = this, pant = Math.sin(time * PANT * TAU), sigh = Math.sin(time * 0.16 * TAU);
    // The neck sinks from its base and the head hangs from it, but it does not look at its own feet
    for (let i = 1; i <= 4; i++) add(turns, `neck_0${i}`, tired * (8 - i * 0.8 + pant * 0.8) + calm * (5.5 - i * 2.2 + sigh * 0.7), 0, 0);
    add(turns, 'head', tired * (3 + pant * 2.2) + calm * (9 + sigh * 1.2), 0, 0);
    add(turns, 'jaw', tired * (11 + pant * 4), 0, 0);
    for (let i = 0; i < TAIL; i++) add(turns, TAIL_BONES[i]!, tired * -(5 - i * 0.35) - calm * (2 - i * 0.4), 0, 0);
    for (const [side, sign] of SIDES) {
      // Hung from the shoulders, the hands sag; a calm dragon spreads them flat and wide
      add(turns, `wing_shoulder${side}`, 0, 0, sign * (tired * 9 + calm * 4));
      add(turns, `wing_elbow${side}`, 0, sign * tired * -6, sign * tired * -7);
      add(turns, `wing_wrist${side}`, 0, sign * tired * 10, sign * tired * -10);
      add(turns, `leg_front${side}`, -20 * tired - 8 * calm, 0, 0);
      add(turns, `leg_front_lower${side}`, 18 * tired, 0, 0);
      add(turns, `leg_rear${side}`, -26 * tired - 6 * calm, 0, 0);
    }
  }
}

/** Bone turns in degrees about the dragon's own axes: x to its left, y up, z forwards. */
export type Turns = Record<string, [x: number, y: number, z: number]>;

const TAU = Math.PI * 2;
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

  pair(turns, 'wing_shoulder', 0, -14 * upstroke, mix(9, 8 + 40 * swing(0), effort));
  pair(turns, 'wing_elbow', 0, 24 * upstroke, mix(-3, 4 + 15 * swing(0.09), effort));
  pair(turns, 'wing_wrist', 0, -34 * upstroke, mix(-3, -2 + 13 * swing(0.16), effort));
  for (let i = 1; i <= 5; i++) {
    // Fingers close towards the leading edge, and the skin between them pushes the tips the other way
    pair(turns, `wing_finger_${i}`, 0, (i - 2) * 7 * upstroke, mix(0, 6 * swing(0.24) * (1 - i * 0.1), effort));
  }

  const sway = (rate: number, lag: number) => Math.sin(time * rate - lag);
  put(turns, 'jaw', -3.5, 0, 0); // sculpted slightly open
  for (let i = 1; i <= 4; i++) put(turns, `neck_0${i}`, 3.5 - 1.5 * effort * swing(0.1), 1.5 * sway(0.7, i * 0.3), 0);
  put(turns, 'head', -9 + 4 * effort * swing(0.15), 2 * sway(0.7, 1.6), 0);
  for (let i = 1; i <= 8; i++) put(turns, `tail_0${i}`, TAIL_CURVE[i - 1]! + 1.6 * effort * swing(0.2 + i * 0.06), 3.2 * sway(1.1, i * 0.55), 0);
  // Legs trail behind, folded against the body
  pair(turns, 'leg_front', 48, 0, 4);
  pair(turns, 'leg_front_lower', -62, 0, 0);
  pair(turns, 'leg_front_foot', 80, 0, 0);
  pair(turns, 'leg_rear', 78, 0, 4);
  pair(turns, 'leg_rear_lower', -8, 0, 0);
  pair(turns, 'leg_rear_hock', 34, 0, 0);
  pair(turns, 'leg_rear_foot', 48, 0, 0);
  return turns;
}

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
  roll: number;
  /** How fast the body turns: right and up are positive. */
  turnRate: number;
  climbRate: number;
}

/** The pose in free flight. Neck and head lead into a turn, and each tail bone follows the one before it. */
export class FlyingBody {
  readonly turns: Turns = {};
  /** Turn and climb rates as each tail bone feels them, base first. */
  private readonly swayed = new Float64Array(TAIL);
  private readonly dipped = new Float64Array(TAIL);
  private look = 0;
  private nod = 0;

  update(motion: FlightMotion, dt: number): Turns {
    const { turns } = this;
    const { tuck, flare, load, roll } = motion;
    flightPose(motion, turns);
    const limit = (v: number, most: number) => Math.max(-most, Math.min(most, v));

    // Folding turns the arm back along the body and closes the hand behind it; it fades the beat out as it goes
    const open = 1 - tuck;
    const fold = (name: string, x: number, y: number, z: number) => {
      for (const [side, sign] of SIDES) {
        const t = turns[name + side]!;
        t[0] = t[0] * open + x * tuck; t[1] = t[1] * open + sign * y * tuck; t[2] = t[2] * open + sign * z * tuck;
      }
    };
    fold('wing_shoulder', 0, 34, -2);
    fold('wing_elbow', 0, -58, -6);
    fold('wing_wrist', 0, 92, -4);
    for (let i = 1; i <= 5; i++) fold(`wing_finger_${i}`, 0, (3 - i) * 13, -1);

    // Hard lift bends the wings up towards the tips. A flare lifts them, tips them back and drops the legs.
    const bend = limit(load - 1, 2.4) * open;
    for (const [side, sign] of SIDES) {
      add(turns, `wing_shoulder${side}`, -16 * flare, sign * -10 * flare, sign * (bend * 4 + flare * 10));
      add(turns, `wing_wrist${side}`, 0, 0, sign * bend * 3.5);
      for (let i = 1; i <= 5; i++) add(turns, `wing_finger_${i}${side}`, 0, 0, sign * bend * 2);
      // The wing on the inside of a roll drops and the other rises
      add(turns, `wing_shoulder${side}`, limit(roll, 60) * 0.12 * -sign * open, 0, 0);
      add(turns, `leg_front${side}`, -34 * flare, 0, 0);
      add(turns, `leg_front_lower${side}`, 30 * flare, 0, 0);
      add(turns, `leg_rear${side}`, -52 * flare, 0, 0);
      add(turns, `leg_rear_foot${side}`, -26 * flare, 0, 0);
    }

    const follow = (rate: number) => 1 - Math.exp(-rate * dt);
    this.look += (limit(motion.turnRate, 60) - this.look) * follow(5);
    this.nod += (limit(motion.climbRate, 50) - this.nod) * follow(5);
    // Turning right is towards -x, which is a negative turn about the vertical; looking up is one about x
    for (let i = 1; i <= 4; i++) add(turns, `neck_0${i}`, -this.nod * 0.09 + flare * 5 - tuck * 2.5, -this.look * 0.13, 0);
    add(turns, 'head', -this.nod * 0.08 + flare * 6 + tuck * 7, -this.look * 0.14, limit(roll, 60) * -0.25);

    const chase = follow(9);
    for (let i = 0; i < TAIL; i++) {
      this.swayed[i]! += ((i ? this.swayed[i - 1]! : limit(motion.turnRate, 70)) - this.swayed[i]!) * chase;
      this.dipped[i]! += ((i ? this.dipped[i - 1]! : limit(motion.climbRate, 60)) - this.dipped[i]!) * chase;
      // The tail trails along the arc that the body has just flown, so it bends the same way as the neck
      add(turns, TAIL_BONES[i]!, this.dipped[i]! * 0.075 + flare * -2 + tuck * 1.5, this.swayed[i]! * 0.1, 0);
    }
    return turns;
  }
}

const SIDES = [['_L', 1], ['_R', -1]] as const;
const TAIL_BONES = Array.from({ length: TAIL }, (_, i) => `tail_0${i + 1}`);

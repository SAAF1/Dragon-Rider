/** Bone turns in degrees about the dragon's own axes: x to its left, y up, z forwards. */
export type Turns = Record<string, [x: number, y: number, z: number]>;

const TAU = Math.PI * 2;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** The same movement on both wings or both legs. */
function pair(turns: Turns, name: string, x: number, y: number, z: number): void {
  turns[`${name}_L`] = [x, y, z];
  turns[`${name}_R`] = [x, -y, -z];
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
export function flightPose({ beat, effort, time }: FlightPose): Turns {
  const phase = beat - Math.floor(beat);
  // Stretch the downstroke over 55% of the beat
  const stroke = phase < 0.55 ? (phase / 0.55) * 0.5 : 0.5 + ((phase - 0.55) / 0.45) * 0.5;
  const swing = (lag: number) => Math.cos((stroke - lag) * TAU);
  const upstroke = Math.max(0, -Math.sin((stroke - 0.03) * TAU)) * effort;
  const turns: Turns = {};

  pair(turns, 'wing_shoulder', 0, -14 * upstroke, mix(9, 8 + 40 * swing(0), effort));
  pair(turns, 'wing_elbow', 0, 24 * upstroke, mix(-3, 4 + 15 * swing(0.09), effort));
  pair(turns, 'wing_wrist', 0, -34 * upstroke, mix(-3, -2 + 13 * swing(0.16), effort));
  for (let i = 1; i <= 5; i++) {
    // Fingers close towards the leading edge, and the skin between them pushes the tips the other way
    pair(turns, `wing_finger_${i}`, 0, (i - 2) * 7 * upstroke, mix(0, 6 * swing(0.24) * (1 - i * 0.1), effort));
  }

  const sway = (rate: number, lag: number) => Math.sin(time * rate - lag);
  turns.jaw = [-3.5, 0, 0]; // sculpted slightly open
  for (let i = 1; i <= 4; i++) turns[`neck_0${i}`] = [3.5 - 1.5 * effort * swing(0.1), 1.5 * sway(0.7, i * 0.3), 0];
  turns.head = [-9 + 4 * effort * swing(0.15), 2 * sway(0.7, 1.6), 0];
  for (let i = 1; i <= 8; i++) turns[`tail_0${i}`] = [-1.5 + 1.2 * effort * swing(0.2 + i * 0.05), 3.2 * sway(1.1, i * 0.55), 0];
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

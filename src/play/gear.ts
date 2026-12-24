import { RIDDEN, type Tuning } from '../physics/flightModel';

/** Gear from the armory, in the order in which Soren would fit it, with its price in Wind-Marks. */
export const PRICES = { saddle: 2, fin: 3, winch: 4 } as const;
export type Piece = keyof typeof PRICES;
export const PIECES = Object.keys(PRICES) as Piece[];

/**
 * How Vael flies with some gear on. The first piece also marks the growth into a Thermal Soarer, with broader wings.
 * The saddle holds the rider, so the pull-out may be harder and blows matter less. The fin rolls quicker and turns tighter.
 * The winch throws the grapple: see grapple.ts.
 */
export function tuned(gear: readonly Piece[]): Tuning {
  if (!gear.length) return RIDDEN;
  const DEG = Math.PI / 180, out: Tuning = { ...RIDDEN, lift: RIDDEN.lift * 1.12, thrust: RIDDEN.thrust * 1.15, thrustEnds: 61, cruise: 28, bank: 67 * DEG };
  if (gear.includes('saddle')) Object.assign(out, { maxLoad: 4.2, climb: 57 * DEG, dive: 68 * DEG, steady: 0.6 });
  if (gear.includes('fin')) Object.assign(out, { bank: 73 * DEG, maxLoad: Math.max(out.maxLoad, 3.9), agile: 2.8, carve: 1.45, induced: RIDDEN.induced * 0.65 });
  return out;
}

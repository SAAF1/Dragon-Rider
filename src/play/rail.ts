import type { Vec3 } from '../physics/flightModel';

/**
 * A stretch of flight laid out beforehand, for a landing, a catch or a scene: which way it goes, and what the wings do.
 * The dragon still moves like one: heading, bank and load follow from the curve, and the body from those.
 */
export interface Rail {
  seconds: number;
  at(t: number): Vec3;
  /** Each 0..1 at a moment. */
  tuck?(t: number): number;
  flare?(t: number): number;
  effort?(t: number): number;
  /** Where the nose points once it stands still, in radians. */
  facing?: number;
}

/** A smooth way from one place and velocity to another. to may move while it is flown. */
export function curve(from: Vec3, going: Vec3, to: Vec3, arriving: Vec3, seconds: number, rest: Partial<Rail> = {}): Rail {
  const a = { ...from }, va = { ...going };
  const mix = (t: number, p: number, v: number, q: number, w: number) => {
    const k = Math.min(Math.max(t / seconds, 0), 1), k2 = k * k, k3 = k2 * k;
    return (2 * k3 - 3 * k2 + 1) * p + (k3 - 2 * k2 + k) * seconds * v + (3 * k2 - 2 * k3) * q + (k3 - k2) * seconds * w;
  };
  return {
    seconds,
    at: (t) => ({ x: mix(t, a.x, va.x, to.x, arriving.x), y: mix(t, a.y, va.y, to.y, arriving.y), z: mix(t, a.z, va.z, to.z, arriving.z) }),
    ...rest,
  };
}

/** Velocity and acceleration on a rail. */
export function motionOn(rail: Rail, t: number): { v: Vec3; a: Vec3 } {
  const h = 1 / 60, m = Math.min(Math.max(t, h), rail.seconds - h), [p, q, r] = [rail.at(m - h), rail.at(m), rail.at(m + h)];
  const part = (k: 'x' | 'y' | 'z') => ({ v: (r[k] - p[k]) / (2 * h) + ((r[k] - 2 * q[k] + p[k]) / (h * h)) * (t - m), a: (r[k] - 2 * q[k] + p[k]) / (h * h) });
  const [x, y, z] = [part('x'), part('y'), part('z')];
  return { v: { x: x.v, y: y.v, z: z.v }, a: { x: x.a, y: y.a, z: z.a } };
}

/** One rail after another. Each should begin where the last one ends, at its speed. */
export function chain(...rails: readonly Rail[]): Rail {
  const starts: number[] = [];
  let seconds = 0;
  for (const rail of rails) { starts.push(seconds); seconds += rail.seconds; }
  const pick = (t: number): [Rail, number] => {
    let i = rails.length - 1;
    while (i > 0 && t < starts[i]!) i--;
    return [rails[i]!, t - starts[i]!];
  };
  const part = (key: 'tuck' | 'flare' | 'effort', otherwise: number) => (t: number) => { const [rail, own] = pick(t); return rail[key]?.(own) ?? otherwise; };
  return { seconds, at: (t) => { const [rail, own] = pick(t); return rail.at(own); }, tuck: part('tuck', 0), flare: part('flare', 0), effort: part('effort', 0.4) };
}

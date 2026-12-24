import * as THREE from 'three/webgpu';
import { abs, atan, clamp, cos, dFdx, dFdy, dot, exp, float, Fn, fract, If, length, max, mix, round, sin, smoothstep, texture, uniform, vec2, vec3 } from 'three/tsl';
import { AIR } from '../light/worldField';

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

export const WIND = Math.atan2(AIR.wind.value.y, AIR.wind.value.x);
/** How rough the sea is, from 0 to 1. Atmosphere sets it for each look. */
export const SWELL = uniform(1);

/**
 * Swells big enough to be real geometry: length and height in metres, and how far each runs off the wind, in radians. The longest two are close in length
 * and heading, so they add up for a few waves and cancel for the next few: that is what makes the sea come in groups.
 */
export const SWELLS = [
  { length: 211, height: 0.77, off: -0.14 },
  { length: 163, height: 0.61, off: 0.13 },
  { length: 109, height: 0.46, off: -0.36 },
  { length: 79, height: 0.38, off: 0.31 },
  { length: 53, height: 0.27, off: -0.64 },
  { length: 37, height: 0.2, off: 0.52 },
  { length: 26, height: 0.14, off: -0.2 },
  { length: 18.3, height: 0.095, off: 0.88 },
  { length: 12.4, height: 0.065, off: -0.55 },
].map((w) => {
  const k = (2 * Math.PI) / w.length;
  return { ...w, k, speed: Math.sqrt(9.81 * k), x: Math.cos(WIND + w.off), z: Math.sin(WIND + w.off) };
});
export type Swell = (typeof SWELLS)[number];

/** Height of the swell in metres at a place and time, for things that float or leap. Ignores the small ripples. */
export function swellHeight(x: number, z: number, seconds: number): number {
  return SWELL.value * SWELLS.reduce((sum, w) => sum + w.height * Math.cos(w.k * (w.x * x + w.z * z) - w.speed * seconds), 0);
}

export const phaseOf = (w: Swell, p: Vec2): Float => p.x.mul(w.x * w.k).add(p.y.mul(w.z * w.k)).sub(AIR.time.mul(w.speed)) as Float;

const [LONG, NEXT] = SWELLS as [Swell, Swell];
/** Seconds from one crest of the long swell to the next. */
const BETWEEN = (4 * Math.PI) / (LONG.speed + NEXT.speed);

/**
 * The long swell where it meets the rocks: seconds since its last crest came by, and how hard that one struck, 0 to about 1.2. High ones come in groups, and no
 * two places get the same from one crest. facing: the way out from the rock. Everything that surf does follows from this, so foam, spray and wet rock keep time.
 */
export function surge(p: Vec2, facing: Vec2): { since: Float; force: Float } {
  const a = phaseOf(LONG, p), b = phaseOf(NEXT, p);
  const x = cos(a).mul(LONG.height).add(cos(b).mul(NEXT.height)).toVar(), y = sin(a).mul(LONG.height).add(sin(b).mul(NEXT.height)).toVar();
  const part = fract(atan(y, x).div(-2 * Math.PI)).toVar();
  const count = round(a.add(b).div(-4 * Math.PI).sub(part)).toVar();
  const group = length(vec2(x, y)).div(LONG.height + NEXT.height);
  const luck = sin(p.x.mul(0.127).add(count.mul(2.1))).mul(sin(p.y.mul(0.109).sub(count.mul(1.3)))).mul(0.5).add(sin(p.x.sub(p.y).mul(0.31).add(count.mul(4.7))).mul(0.25)).add(0.5);
  const struck = smoothstep(-0.7, 0.75, dot(facing, vec2(Math.cos(WIND), Math.sin(WIND))).negate());
  return { since: part.mul(BETWEEN).toVar() as Float, force: SWELL.mul(group.mul(0.62).add(0.5)).mul(struck.mul(0.72).add(0.28)).mul(mix(float(0.45), float(1.3), clamp(luck, 0, 1))).toVar() as Float };
}

/** How far up its climb the water stands, seconds after the crest: it shoots up and runs back slowly. */
const climb = (since: Float): Float => exp(since.mul(-2.6)).oneMinus().mul(exp(max(since.sub(1.1), 0).div(-2.3))) as Float;

/** Higher than this above the sea no wave climbs. */
const HIGHEST = 26;

/** Waves on the face of a rock. n: the way it faces. grain: a fine texture that tears them. white: foam that covers the rock. wet: how wet it leaves it. web: the tears, 0..1. */
export function washOver(p: Vec3, n: Vec3, grain: THREE.Texture): { white: Float; wet: Float; web: Float } {
  const along = p.x.add(p.z.mul(0.83)), place = vec2(along, p.y).toVar(), dx = dFdx(place).toVar(), dy = dFdy(place).toVar();
  const all = Fn(() => {
    const out = vec3(0).toVar();
    // Most rock is far above the sea and need not ask
    If(p.y.lessThan(HIGHEST), () => {
      const read = (wide: number, tall: number, slide: Float) => { const size = vec2(wide, tall); return texture(grain, place.div(size).add(vec2(0, slide))).grad(dx.div(size), dy.div(size)).b; };
      const web = smoothstep(0.2, 0.8, read(6.1, 17, AIR.time.mul(0.02) as Float).mul(0.55).add(read(1.9, 4.3, float(0)).mul(0.45))).toVar();
      const wave = climbing(p, n, web as Float);
      out.assign(vec3(wave.white, wave.wet, web));
    });
    return out;
  })().toVar() as unknown as Vec3;
  return { white: all.x as Float, wet: all.y as Float, web: all.z as Float };
}

function climbing(p: Vec3, n: Vec3, web: Float): { white: Float; wet: Float } {
  const facing = n.xz.div(max(length(n.xz), 0.2)) as Vec2, { since, force } = surge(p.xz as Vec2, facing);
  const highest = force.mul(force).mul(9).add(force.mul(3.4)).add(0.6).min(13).toVar();
  const edge = highest.mul(climb(since)).add(web.sub(0.5).add(sin(p.x.mul(0.9).add(p.z.mul(1.3))).mul(sin(p.x.mul(0.37).sub(p.z.mul(0.53)))).mul(0.3)).mul(highest.mul(0.75).add(1))).toVar();
  const under = smoothstep(edge.add(0.35), edge.sub(0.7), p.y);
  const fresh = exp(since.div(-3.4)).mul(1.2).toVar();
  const rim = smoothstep(0.9, 0, abs(p.y.sub(edge))).mul(0.35).mul(fresh);
  return {
    white: clamp(under.mul(smoothstep(float(1.12).sub(fresh), float(1.95).sub(fresh), web.add(0.3))).add(rim), 0, 0.96).mul(smoothstep(-0.2, 1.1, p.y)).mul(smoothstep(highest.mul(1.25), highest.mul(0.35), p.y).mul(0.75).add(0.25)) as Float,
    wet: smoothstep(highest.mul(1.15).add(0.8), highest.mul(0.55), p.y) as Float,
  };
}

/** Rises and falls of the sea against the rock at toRock metres from it. */
export const heave = (toRock: Float, since: Float, force: Float): Float => exp(toRock.div(-6.5)).mul(force).mul(climb(since).mul(1.9).sub(0.35)) as Float;


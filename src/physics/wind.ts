import { ZONES } from '../world/zones';
import type { Vec3 } from './flightModel';

/** A column of rising air. */
export interface Thermal { x: number; z: number; radius: number; low: number; high: number; lift: number }
/** Fast air along a straight course from one point to another. */
export interface Jet { from: readonly [number, number, number]; to: readonly [number, number, number]; radius: number; speed: number }

const at = (zone: keyof typeof ZONES, x: number, z: number, rest: Omit<Thermal, 'x' | 'z'>): Thermal =>
  ({ x: ZONES[zone].centre[0] + x, z: ZONES[zone].centre[1] + z, ...rest });
const [canyonX, canyonZ] = ZONES.cloudsea.centre;

/** One way up near every zone, and each one tops out where the next zone starts. */
export const THERMALS: readonly Thermal[] = [
  at('cloudsea', 0, -1150, { radius: 110, low: 0, high: 950, lift: 10 }),
  at('cloudsea', -420, 900, { radius: 90, low: 0, high: 600, lift: 8 }),
  at('skarhold', 160, 480, { radius: 95, low: 0, high: 1100, lift: 9 }),
  at('arches', -420, 420, { radius: 100, low: 200, high: 1600, lift: 9 }),
  at('arches', 420, -620, { radius: 100, low: 700, high: 1950, lift: 10 }),
  at('academy', -60, 620, { radius: 100, low: 1100, high: 2200, lift: 9 }),
  at('crown', 330, 620, { radius: 110, low: 1200, high: 2650, lift: 11 }),
];

/** Down the middle of the sea-stack canyon, away from its mouth. */
export const JETS: readonly Jet[] = [
  { from: [canyonX, 45, canyonZ + 800], to: [canyonX, 60, canyonZ - 950], radius: 75, speed: 18 },
];

const smooth = (edge0: number, edge1: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export interface Air { wind: Vec3; /** 0..1: how deep inside a thermal or a jet. */ thermal: number; jet: number }
export const stillAir = (): Air => ({ wind: { x: 0, y: 0, z: 0 }, thermal: 0, jet: 0 });

/** The wind at a point, written into out. Scenes may bring their own air. */
export function windAt(p: Vec3, out: Air, thermals: readonly Thermal[] = THERMALS, jets: readonly Jet[] = JETS): Air {
  const { wind } = out;
  wind.x = wind.y = wind.z = out.thermal = out.jet = 0;
  for (const t of thermals) {
    const away = ((p.x - t.x) ** 2 + (p.z - t.z) ** 2) / t.radius ** 2;
    if (away > 4) continue;
    const share = Math.exp(-away * 1.4) * smooth(t.low - 60, t.low + 40, p.y) * (1 - smooth(t.high - 200, t.high, p.y));
    wind.y += t.lift * share;
    out.thermal = Math.max(out.thermal, share);
  }
  for (const j of jets) {
    const dx = j.to[0] - j.from[0], dy = j.to[1] - j.from[1], dz = j.to[2] - j.from[2];
    const length = Math.hypot(dx, dy, dz);
    const along = ((p.x - j.from[0]) * dx + (p.y - j.from[1]) * dy + (p.z - j.from[2]) * dz) / length;
    if (along < 0 || along > length) continue;
    const k = along / length;
    const off = Math.hypot(p.x - j.from[0] - dx * k, p.y - j.from[1] - dy * k, p.z - j.from[2] - dz * k);
    const share = (1 - smooth(j.radius * 0.45, j.radius, off)) * smooth(0, 150, along) * (1 - smooth(length - 200, length, along));
    wind.x += (dx / length) * j.speed * share;
    wind.y += (dy / length) * j.speed * share;
    wind.z += (dz / length) * j.speed * share;
    out.jet = Math.max(out.jet, share);
  }
  return out;
}

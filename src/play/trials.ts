import type { Vec3 } from '../physics/flightModel';
import type { Thermal } from '../physics/wind';

/** The four courses of the academy, and the rules by which a run is judged. Pure numbers: nothing here draws. */
export type TrialId = 'rings' | 'dive' | 'thermal' | 'catch';
export const TRIALS: readonly TrialId[] = ['rings', 'dive', 'thermal', 'catch'];
/** 0 none, 1 bronze, 2 silver, 3 gold: as many Wind-Marks as well. */
export type Medal = 0 | 1 | 2 | 3;

export interface Gate extends Vec3 { /** The way through it: heading, and climb. */ heading: number; pitch: number; radius: number }
export interface Course {
  id: TrialId;
  start: Vec3 & { heading: number; pitch?: number };
  gates: readonly Gate[];
  /** Seconds for gold, for silver, and to pass at all. */
  times: readonly [gold: number, silver: number, bronze: number];
  thermals?: readonly Thermal[];
  /** Beating the wings makes the clock run faster by this much. */
  tiring?: number;
  /** Kael must be caught after the last gate, and before falling below this height. */
  caught?: number;
}

/** Seconds that a missed gate costs, and how many may be missed. */
export const MISSED = { costs: 3, most: 3 };
/** Through the middle: this share of the radius. It pays with a push of wind, in m/s. */
export const CLEAN = { within: 0.5, gust: 7 };

const NORTH = Math.PI, DEG = Math.PI / 180;
/** Gates along a way: each faces from the one before to the one after. */
export function along(points: readonly (readonly [number, number, number, number?])[], start: Vec3, radius: number): Gate[] {
  return points.map(([x, y, z, r], i) => {
    const a = i ? { x: points[i - 1]![0], y: points[i - 1]![1], z: points[i - 1]![2] } : start, next = points[i + 1] ?? points[i]!;
    const dx = next[0] - a.x, dy = next[1] - a.y, dz = next[2] - a.z;
    return { x, y, z, heading: Math.atan2(dx, dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), radius: r ?? radius };
  });
}

const RINGS_START = { x: 1650, y: 1700, z: -1490, heading: NORTH };
const DIVE_START = { x: 0, y: 640, z: 2660, heading: NORTH };
const THERMALS: readonly Thermal[] = [
  { x: 1750, z: -330, radius: 100, low: 780, high: 1330, lift: 21 }, { x: 1610, z: -620, radius: 100, low: 960, high: 1540, lift: 21 },
  { x: 1760, z: -900, radius: 100, low: 1150, high: 1740, lift: 21 }, { x: 1650, z: -1200, radius: 100, low: 1340, high: 1950, lift: 21 },
];
const THERMAL_START = { x: 1770, y: 960, z: -110, heading: NORTH };
const CATCH_START = { x: 1650, y: 2150, z: -1380, heading: NORTH };

export const COURSES: Readonly<Record<TrialId, Course>> = {
  // Round one pillar of the middle ring, across its front, and round the other
  rings: {
    id: 'rings', start: RINGS_START, times: [46.5, 54, 80],
    gates: along([
      [1655, 1708, -1690], [1664, 1712, -1880], [1745, 1720, -2015], [1868, 1716, -1975], [1902, 1705, -1845],
      [1800, 1692, -1722], [1590, 1686, -1735], [1365, 1700, -1850], [1235, 1712, -2010], [1108, 1702, -1935],
    ], RINGS_START, 26),
  },
  // Down between the sea stacks, over the swell, and up
  dive: {
    id: 'dive', start: DIVE_START, times: [25.2, 29, 44],
    gates: along([
      [0, 420, 2490, 26], [0, 150, 2300, 26], [2, 19, 2120], [-7, 15, 1945], [2, 19, 1775], [0, 66, 1615, 26], [0, 142, 1465, 30],
    ], DIVE_START, 24),
  },
  // Four columns of warm air from under the cloud to the rim. Wings that rest are quicker than wings that beat
  thermal: {
    id: 'thermal', start: THERMAL_START, times: [70, 88, 145], thermals: THERMALS, tiring: 1,
    // They lie flat in the columns: one rises through them
    gates: along(THERMALS.map(({ x, z, high }) => [x, high - 190, z] as const), THERMAL_START, 42).map((g) => ({ ...g, pitch: 80 * DEG })),
  },
  // Fall through the first ring, glide through the second, and whistle
  catch: {
    id: 'catch', start: CATCH_START, times: [19, 25, 45], caught: 1480,
    gates: [
      { x: 1650, y: 2000, z: -1545, heading: NORTH, pitch: -72 * DEG, radius: 27 },
      { x: 1650, y: 1872, z: -1768, heading: NORTH, pitch: -20 * DEG, radius: 27 },
    ],
  },
};

export type RunNews = 'gate' | 'clean' | 'missed' | undefined;

/** One attempt at a course. */
export class Run {
  /** The next gate. */
  next = 0;
  time = 0;
  clean = 0;
  missed = 0;
  /** Set once Kael sits on Vael again after the last gate. */
  private was?: Vec3 | undefined;
  private home = false;
  private fallen = false;

  constructor(readonly course: Course) {}

  get gate(): Gate | undefined {
    return this.course.gates[this.next];
  }

  get done(): boolean {
    return !this.gate && (!this.course.caught || this.home);
  }

  get lost(): boolean {
    return !!this.fallen || this.time > this.course.times[2] || this.missed > MISSED.most;
  }

  get medal(): Medal {
    if (!this.done || this.lost) return 0;
    const [gold, silver] = this.course.times;
    return this.time <= gold ? 3 : this.time <= silver ? 2 : 1;
  }

  /** Kael was caught. */
  caught(): void {
    if (!this.gate) this.home = true;
  }

  /** p: where the player is now. effort: how hard Vael beats, 0..1. */
  step(p: Vec3, effort: number, dt: number): RunNews {
    if (this.done || this.lost) return undefined;
    this.time += dt * (1 + (this.course.tiring ?? 0) * (effort > 0.75 ? 1 : 0));
    if (p.y < (this.course.caught ?? -Infinity)) this.fallen = true;
    const { was, gate: g } = this;
    this.was = { ...p };
    if (!was || !g) return undefined;
    const n = { x: Math.sin(g.heading) * Math.cos(g.pitch), y: Math.sin(g.pitch), z: Math.cos(g.heading) * Math.cos(g.pitch) };
    const before = (was.x - g.x) * n.x + (was.y - g.y) * n.y + (was.z - g.z) * n.z, after = (p.x - g.x) * n.x + (p.y - g.y) * n.y + (p.z - g.z) * n.z;
    // From either side: whoever comes round again may take it backwards
    if (before * after > 0 || before === after) return undefined;
    const k = before / (before - after), off = Math.hypot(was.x + (p.x - was.x) * k - g.x, was.y + (p.y - was.y) * k - g.y, was.z + (p.z - was.z) * k - g.z);
    if (off <= g.radius) {
      this.next++;
      if (off > g.radius * CLEAN.within) return 'gate';
      this.clean++;
      return 'clean';
    }
    // Close by and going the right way: too late to turn, so on to the next
    if (before > 0 || off > g.radius * 5) return undefined;
    this.missed++;
    this.time += MISSED.costs;
    this.next++;
    return 'missed';
  }
}

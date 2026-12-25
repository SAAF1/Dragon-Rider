import * as THREE from 'three/webgpu';

/** Points at even steps of time along a fall. */
export const STEPS = 48;
const GRAVITY = 9.81, TICK = 1 / 40;
/** A stream narrower than this slips over its lip instead of shooting out. */
const BROOK_WIDTH = 4;

/** How the water of one fall moves, from the lip to the foot. */
export interface Course {
  /** Seconds from lip to foot. */
  seconds: number;
  /** Way out from the cliff, level. */
  out: THREE.Vector3;
  points: THREE.Vector3[];
  /** Metres fallen along the way, metres per second, half the width, and how much water a line of sight meets, 0..1. */
  run: number[];
  speed: number[];
  half: number[];
  much: number[];
  /** Where it strikes a ledge: share of the seconds, and how hard, 0..1. */
  hits: { at: number; force: number }[];
  /** Whether it reaches the sea whole, or breaks up in the air on the way. */
  arrives: boolean;
}

/** Where on a path the water goes over the edge. The path starts a way back on level ground: that is the stream which feeds the fall. */
export function lipOf(path: readonly THREE.Vector3[]): number {
  for (let i = 0; i < path.length - 2; i++) {
    const [a, b, c] = [path[i]!, path[i + 1]!, path[i + 2]!];
    if (a.y - b.y > Math.hypot(b.x - a.x, b.z - a.z) * 0.8 && b.y - c.y > Math.hypot(c.x - b.x, c.z - b.z) * 0.8) return i;
  }
  return 0;
}

/**
 * Let water fall down a path that is known to be clear of the rock. It leaves the lip with a little speed, falls freely as air slows it,
 * and where the rock stands out further than its own curve would go it strikes, loses speed and spreads.
 */
export function fallCourse(path: THREE.Vector3[], width: number): Course {
  const lip = lipOf(path);
  const start = path[lip]!, end = path[path.length - 1]!, out = new THREE.Vector3(end.x - start.x, 0, end.z - start.z);
  if (out.lengthSq() < 1e-6) out.set(1, 0, 0);
  out.normalize();
  /** Where the clear path passes a height. */
  let at = lip;
  const clear = (y: number, into: THREE.Vector3): THREE.Vector3 => {
    while (at < path.length - 2 && path[at + 1]!.y > y) at++;
    const a = path[at]!, b = path[at + 1]!;
    return into.lerpVectors(a, b, Math.min(Math.max((a.y - y) / Math.max(a.y - b.y, 1e-3), 0), 1)).setY(y);
  };
  const arrives = end.y < 25, floor = arrives ? 0.4 : end.y, fastest = 23 + width * 0.35;
  /** After so many metres in the air little is left but drops. */
  const lasts = 130 + width * 10;
  const trace: { p: THREE.Vector3; run: number; speed: number; spread: number }[] = [];
  const hits: Course['hits'] = [], here = new THREE.Vector3(), wall = new THREE.Vector3();
  let y = start.y, down = width < BROOK_WIDTH ? 0.5 : 1.5, away = width < BROOK_WIDTH ? 0.35 : 2.6, beyond = 0, burst = 0, run = 0, before = clear(y, wall).dot(out), struck = -1e3;
  const along = () => { here.copy(wall).addScaledVector(out, beyond); return here.clone(); };
  trace.push({ p: along(), run, speed: Math.hypot(down, away), spread: 1 });
  while (y > floor && trace.length < 6000) {
    down += GRAVITY * (1 - (down / fastest) ** 2) * TICK;
    away *= Math.exp(-0.3 * TICK);
    y = Math.max(y - down * TICK, floor);
    const now = clear(y, wall).dot(out), rockOut = (now - before) / TICK;
    before = now;
    beyond += (away - rockOut) * TICK;
    if (beyond < 0) {
      // The rock stands further out than the water would go by itself
      const short = rockOut - away, force = Math.min(Math.max((short - 1.5) / 12, 0), 1);
      beyond = 0;
      if (force > 0.02) {
        if (run - struck > 14) hits.push({ at: trace.length, force });
        else hits[hits.length - 1]!.force = Math.max(hits[hits.length - 1]!.force, force);
        struck = run;
        down *= 1 - 0.55 * force;
        away = Math.min(Math.max(away, down * 0.35 + 1), 6);
        burst = Math.min(burst + force * 0.3, 0.7);
      }
    }
    const speed = Math.hypot(down, away);
    run += speed * TICK;
    // Air tears the edges off, and every ledge throws the water apart
    trace.push({ p: along(), run, speed, spread: 1 + 0.75 * (1 - Math.exp(-trace.length * TICK / 6)) + burst });
  }
  const pick = <T>(of: (t: (typeof trace)[number]) => T): T[] => Array.from({ length: STEPS }, (_, i) => of(trace[Math.round((i / (STEPS - 1)) * (trace.length - 1))]!));
  const first = trace[0]!.speed;
  return {
    seconds: (trace.length - 1) * TICK, out, arrives,
    points: pick((t) => t.p), run: pick((t) => t.run), speed: pick((t) => t.speed),
    half: pick((t) => (width / 2) * t.spread),
    // The same water, spread over more length and more width as it goes
    much: pick((t) => Math.min(1, 1.2 * Math.min(Math.max(width / 14, 0.8), 2.2) ** 0.4 * (first / t.speed) ** 0.12 / t.spread ** 0.35) * Math.max(Math.exp(-((t.run / lasts) ** 2)), arrives ? 0.62 : 0)),
    hits: hits.map((h) => ({ at: h.at / (trace.length - 1), force: h.force })).filter((h) => h.at > 0.06 && h.at < 0.94 && h.force > 0.1),
  };
}

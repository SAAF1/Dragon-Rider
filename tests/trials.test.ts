import { describe, expect, it } from 'vitest';
import { GLIDER, idlePilot, RIDDEN, startFlight, STEP, stepFlight, wrap, type FlightState, type Pilot, type Vec3 } from '../src/physics/flightModel';
import { JETS, stillAir, THERMALS, windAt } from '../src/physics/wind';
import { curve, motionOn } from '../src/play/rail';
import { asDrawn, Flyer } from '../src/play/flyer';
import type { Collider } from '../src/physics/collider';
import { fallStep } from '../src/play/leap';
import { COURSES, MISSED, Run, TRIALS, type Gate, type TrialId } from '../src/play/trials';
import { swing } from '../src/play/grapple';
import { PRICES, tuned } from '../src/play/gear';
import { marksOf, parseProgress, Winnings } from '../src/story/save';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** Steers like someone who sees where a gate leads: skill 1 lines up early and never wastes a beat, 0 heads straight for its middle. */
function pilot(s: FlightState, g: Gate, skill: number, id: TrialId, out: Pilot): void {
  const p = s.position, d = Math.hypot(g.x - p.x, g.y - p.y, g.z - p.z), back = d < 28 || id === 'thermal' ? 0 : Math.min(d * 0.45, 80) * skill, flat = Math.cos(g.pitch);
  let to: Vec3 = { x: g.x - Math.sin(g.heading) * flat * back, y: g.y - Math.sin(g.pitch) * back, z: g.z - Math.cos(g.heading) * flat * back };
  const across = Math.hypot(g.x - p.x, g.z - p.z), round = id === 'thermal' && p.y < g.y + 4 && across < 75;
  if (id === 'thermal' && !round) to = { x: g.x, y: p.y - 4, z: g.z };
  const off = wrap(Math.atan2(to.x - p.x, to.z - p.z) - s.heading), up = Math.atan2(to.y - p.y, Math.max(Math.hypot(to.x - p.x, to.z - p.z), 1));
  // Round and round at 38 m, leaning in or out as needed
  const ring = wrap(Math.atan2(g.x - p.x, g.z - p.z) - (Math.PI / 2) * clamp(1 + (38 - across) / 38, 0, 1.6) - s.heading);
  out.roll = clamp(round ? -ring * 1.6 - 0.45 : -off * 2.3, -1, 1);
  out.pitch = round ? clamp((s.airspeed - 15) / 6, -0.3, 0.5) : clamp(up > 0 ? up / 0.9 : up / 1.08, -1, 1);
  const steep = up < -0.4;
  out.tuck = steep && skill > 0.3 ? 1 : 0;
  out.beat = id !== 'thermal' && !steep && s.airspeed < 34 + 14 * skill ? 1 : 0;
}
function fly(id: TrialId, skill: number, tuning = RIDDEN): Run {
  const course = COURSES[id], run = new Run(course), s = startFlight(course.start, course.start.heading, 30), wish = idlePilot(), air = stillAir(), thermals = [...THERMALS, ...(course.thermals ?? [])];
  for (let t = 0; t < 200 && !run.done && !run.lost; t += STEP) {
    if (run.gate) pilot(s, run.gate, skill, id, wish);
    windAt(s.position, air, thermals, JETS);
    stepFlight(s, wish, air.wind, s.position.y, tuning);
    run.step(s.position, s.effort, STEP);
  }
  return run;
}
/** The whole of the whistle-catch: jump, steer the fall, open, glide, fold, and be caught after some seconds. */
function leap(late: number): Run {
  const course = COURSES.catch, run = new Run(course), p: Vec3 = { ...course.start }, v: Vec3 = { x: 0, y: 7, z: -30 }, [a, b] = course.gates as unknown as [Gate, Gate];
  let t = 0;
  const heading = Math.PI, dt = 1 / 60;
  // On Vael until 95 m before the first gate
  p.z -= 65; run.time += 65 / 30;
  for (; run.next < 1 && !run.lost && t < 60; t += dt) {
    const left = Math.max((p.y - a.y) / Math.max(-v.y, 12), 0.4);
    fallStep(p, v, heading, { right: clamp((a.x - p.x - v.x * left * 0.7) / 12, -1, 1), ahead: clamp(-(a.z - p.z - v.z * left * 0.7) / 12, -1, 1), dive: 0 }, dt);
    run.step(p, 0, dt);
  }
  const s = startFlight(p, heading, 26), wish = idlePilot(), still = stillAir();
  for (; run.next < 2 && !run.lost && t < 60; t += STEP) {
    pilot(s, b, 1, 'rings', wish);
    stepFlight(s, wish, still.wind, 500, GLIDER);
    run.step(s.position, 0, STEP);
  }
  for (let k = 0; k < late; k += dt) run.step(s.position, 0, dt);
  run.caught();
  return run;
}

describe('the trials', () => {
  it.each(['rings', 'dive', 'thermal'] as const)('%s: gold for a master, a pass for whoever just heads for the gates', (id) => {
    const master = fly(id, id === 'dive' ? 0.6 : 1), plain = fly(id, 0);
    if (process.env.TIMES) console.log(id, [1, 0.6, 0.3, 0].map((k) => { const r = fly(id, k); return `${k}: ${r.time.toFixed(1)} s, missed ${r.missed}, clean ${r.clean}, medal ${r.medal}`; }).join(' | '));
    if (process.env.TIMES) console.log(id, 'geared', [1, 0.6, 0].map((k) => { const r = fly(id, k, tuned(['saddle', 'fin'])); return `${k}: ${r.time.toFixed(1)} s, missed ${r.missed}`; }).join(' | '));
    expect(master.missed).toBe(0);
    expect(master.medal).toBe(3);
    // Not a gift either
    expect(master.time).toBeGreaterThan(COURSES[id].times[0] * 0.8);
    expect(plain.medal).toBeGreaterThan(0);
    // Gold is for those who line up early. In the thermal every pilot of this test flies the same rounds, so there the margin counts
    if (id === 'thermal') expect(COURSES[id].times[0] - master.time).toBeLessThan(5);
    else expect(fly(id, 0.3).medal).toBeLessThan(3);
  });
  it('catch: gold for a quick whistle, silver or bronze for a late one', () => {
    if (process.env.TIMES) console.log('catch', [1.6, 5, 12].map((k) => `${k}: ${leap(k).time.toFixed(1)} medal ${leap(k).medal}`).join(' | '));
    expect(leap(2).medal).toBe(3);
    expect([1, 2]).toContain(leap(7).medal);
  });
  it('a missed gate costs seconds and the course goes on; too many end it', () => {
    const run = new Run(COURSES.rings);
    const [g] = COURSES.rings.gates as unknown as [Gate];
    const at = (k: number) => ({ x: g.x + 60 + Math.sin(g.heading) * k, y: g.y, z: g.z + Math.cos(g.heading) * k });
    run.step(at(-5), 0, 0.1);
    expect(run.step(at(5), 0, 0.1)).toBe('missed');
    expect(run.time).toBeCloseTo(0.2 + MISSED.costs);
    expect(run.next).toBe(1);
    run.missed = MISSED.most + 1;
    expect(run.lost).toBe(true);
    expect(run.medal).toBe(0);
  });
  it('stand clear of each other, each within reach of the last', () => {
    for (const id of TRIALS) {
      const { start, gates } = COURSES[id];
      gates.forEach((g, i) => {
        const a = gates[i - 1] ?? start, d = Math.hypot(g.x - a.x, g.y - a.y, g.z - a.z);
        expect(d).toBeGreaterThan(80);
        expect(d).toBeLessThan(420);
      });
    }
  });
});

describe('a rail', () => {
  it('begins and ends where and how it is told to, without a jerk', () => {
    const way = curve({ x: 0, y: 50, z: 0 }, { x: 0, y: 0, z: -30 }, { x: 10, y: 1, z: -90 }, { x: 0, y: -1, z: -2 }, 5);
    expect(way.at(0)).toEqual({ x: 0, y: 50, z: 0 });
    expect(way.at(5).z).toBeCloseTo(-90);
    expect(motionOn(way, 0).v.z).toBeCloseTo(-30, 0);
    expect(motionOn(way, 5).v.y).toBeCloseTo(-1, 0);
    for (let t = 0; t < 5; t += 0.1) expect(Math.hypot(...Object.values(motionOn(way, t).a) as [number, number, number])).toBeLessThan(40);
  });
});

describe('gear', () => {
  /** Seconds to turn right round, at full lean from level flight. */
  const round = (gear: Parameters<typeof tuned>[0]) => {
    const s = startFlight({ x: 0, y: 900, z: 0 }, 0, 34), wish = { ...idlePilot(), roll: 1, beat: 1, pitch: 0.15 }, calm = stillAir(), T = tuned(gear);
    let turned = 0, t = 0;
    for (; Math.abs(turned) < Math.PI * 2 && t < 40; t += STEP) {
      const was = s.heading;
      stepFlight(s, wish, calm.wind, 900, T);
      turned += wrap(s.heading - was);
    }
    return t;
  };
  it('every piece can be felt: the fin turns tighter, the first one carries more', () => {
    const bare = round([]), saddle = round(['saddle']), fin = round(['saddle', 'fin']);
    expect(saddle).toBeLessThan(bare);
    expect(fin).toBeLessThan(saddle * 0.93);
    expect(tuned(['winch']).lift).toBeGreaterThan(tuned([]).lift);
  });
  it('a line swings a flyer round a post without costing speed', () => {
    const s = startFlight({ x: 0, y: 500, z: 0 }, 0, 40), post = { x: 45, y: 505, z: 10 }, calm = stillAir();
    const length = Math.hypot(45, 5, 10);
    for (let t = 0; t < 1.6; t += STEP) {
      stepFlight(s, { ...idlePilot(), roll: -0.6, beat: 1 }, calm.wind, 500);
      swing(s, post, length);
      expect(Math.hypot(s.position.x - post.x, s.position.y - post.y, s.position.z - post.z)).toBeLessThan(length + 0.01);
    }
    expect(s.airspeed).toBeGreaterThan(36);
    expect(Math.abs(wrap(Math.atan2(s.air.x, s.air.z)))).toBeGreaterThan(1);
  });
});

describe('what has been won', () => {
  it('is saved, and damage is left out', () => {
    expect(parseProgress('{"scene":"a3_armory","medals":{"rings":3,"dive":9,"x":1},"best":{"rings":41.5,"dive":-1},"gear":["fin","crown"]}')).toEqual({ scene: 'a3_armory', medals: { rings: 3 }, best: { rings: 41.5 }, gear: ['fin'] });
  });
  it('better medals bring only the difference, and gear is paid for once', () => {
    const w = new Winnings('a3_trials', undefined);
    expect(w.win('rings', 1, 80)).toEqual({ marks: 1, best: false });
    expect(w.win('rings', 3, 45)).toEqual({ marks: 2, best: true });
    expect(w.win('rings', 2, 50)).toEqual({ marks: 0, best: false });
    expect(w.marks).toBe(3);
    expect(w.buy('winch')).toBe(false);
    expect(w.buy('saddle')).toBe(true);
    expect(w.buy('saddle')).toBe(false);
    expect(w.marks).toBe(3 - PRICES.saddle);
    expect(marksOf({ medals: { rings: 3, dive: 3, thermal: 3, catch: 3 }, gear: ['saddle', 'fin', 'winch'] })).toBe(3);
  });
});

describe('cameras in flight', () => {
  it('see a flyer move evenly, however short the frames are', () => {
    const f = new Flyer({ sweep: () => 1, nearest: () => false } as unknown as Collider, { x: 0, y: 1700, z: 0 }, 0, 30), wish = idlePilot(), still = { x: 0, y: 0, z: 0 };
    const seen: number[] = [], raw: number[] = [];
    for (let i = 0; i < 200; i++) {
      f.begin(1 / 170);
      while (f.step(wish, () => still, () => 0)) { /* the whole frame */ }
      f.settle(wish, i / 170, 1 / 170);
      raw.push(f.state.position.z);
      seen.push(asDrawn([f, undefined], () => f.state.position.z));
      expect(f.state.position.z).toBe(raw.at(-1));
    }
    const least = (z: number[]) => Math.min(...z.slice(20).map((v, i) => v - z[i + 19]!));
    expect(least(raw)).toBe(0);
    expect(least(seen)).toBeGreaterThan(0.1);
  });
});

describe('rails', () => {
  const open = { sweep: () => 1, nearest: () => false } as unknown as Collider;
  it.each([2.66, 0.5, -1.2])('a dragon that drifts backwards on a short rail keeps facing where it should (%s)', (heading) => {
    const f = new Flyer(open, { x: 0, y: 1700, z: 0 }, heading, 30), s = f.state, p = s.position, on = { x: Math.sin(heading) * 3.2, z: Math.cos(heading) * 3.2 };
    f.follow(curve(p, s.air, { x: p.x + on.x * 2.3, y: p.y + 2.53, z: p.z + on.z * 2.3 }, { x: on.x, y: 1.1, z: on.z }, 2.3, { facing: heading }));
    let most = 0;
    for (let i = 0; i < 270; i++) {
      f.begin(1 / 120);
      f.glide(1 / 120);
      most = Math.max(most, Math.abs(wrap(s.heading - heading)));
    }
    expect(most).toBeLessThan(0.12);
  });
  it('turns to fly the way it goes, even when it starts out the wrong way', () => {
    const f = new Flyer(open, { x: 0, y: 1700, z: 0 }, 0, 25), s = f.state;
    f.follow(curve(s.position, { x: 0, y: 0, z: 25 }, { x: 80, y: 1700, z: -60 }, { x: 0, y: 0, z: -2 }, 8, { facing: Math.PI }));
    for (let i = 0; i < 950; i++) { f.begin(1 / 120); f.glide(1 / 120); }
    expect(Math.abs(wrap(s.heading - Math.PI))).toBeLessThan(0.25);
  });
});

import { describe, expect, it } from 'vitest';
import { GLIDER, idlePilot, startFlight, STEP, stepFlight, RIDDEN, TUNING, wrap, type Tuning } from '../src/physics/flightModel';
import { Aim } from '../src/play/aim';

const FRAME = 1 / 60, calm = { x: 0, y: 0, z: 0 };

/** Turn the mouse once, by x and y radians, and fly on for some seconds. */
function fly(T: Tuning, x: number, y: number, seconds: number, keys: { roll?: number; pitch?: number } = {}) {
  const s = startFlight({ x: 0, y: 900, z: 0 }, 0, T === GLIDER ? 26 : 30), aim = new Aim(0), trace: { t: number; off: number; pitch: number; path: number }[] = [];
  let viewAtOnce = NaN;
  for (let i = 0; i < seconds * 60; i++) {
    const pilot = { ...idlePilot(), ...keys, look: i === 60 ? { x, y } : { x: 0, y: 0 } }, was = aim.heading;
    aim.steer(pilot, s, FRAME, T);
    if (i === 60) viewAtOnce = wrap(aim.heading - was);
    for (let k = 0; k < 2; k++) stepFlight(s, pilot, calm, 900, T);
    expect(STEP * 2).toBeCloseTo(FRAME);
    aim.follow(s.heading, s.pitch, FRAME);
    trace.push({ t: i / 60 - 1, off: wrap(aim.heading - s.heading), pitch: aim.pitch, path: Math.asin(s.air.y / s.airspeed) });
  }
  return { s, aim, trace, viewAtOnce };
}

describe('the mouse', () => {
  it('turns the view in the same picture, by all of its travel', () => {
    for (const x of [0.05, -0.4, 1]) expect(fly(TUNING, x, 0, 1.1).viewAtOnce).toBeCloseTo(x, 5);
  });
  it('is followed by whoever flies, who gets there soon and does not weave about', () => {
    for (const T of [TUNING, RIDDEN, GLIDER]) for (const x of [0.3, -0.8]) {
      const { trace, aim } = fly(T, x, 0, 8);
      expect(aim.turning).toBe(true);
      const arrived = trace.find(({ t, off }) => t > 0 && Math.abs(off) < 0.06)!;
      expect(arrived.t).toBeLessThan(T === GLIDER ? 3.6 : 3);
      expect(Math.max(...trace.filter(({ t }) => t > arrived.t).map(({ off }) => -off * Math.sign(x)))).toBeLessThan(0.07);
      expect(Math.abs(trace.at(-1)!.off)).toBeLessThan(0.02);
    }
  });
  it('chooses how steeply to climb and dive', () => {
    const up = fly(TUNING, 0, 0.4, 5).trace.at(-1)!, down = fly(TUNING, 0, -0.5, 5).trace.at(-1)!;
    expect(up.path).toBeGreaterThan(0.25);
    expect(down.path).toBeLessThan(-0.35);
  });
  it('asks for nothing when it lies still', () => {
    const { s, aim } = fly(TUNING, 0, 0, 6);
    expect(aim.turning).toBe(false);
    expect(Math.abs(s.heading)).toBeLessThan(1e-6);
  });
  it('never makes the view jump when keys take over', () => {
    const s = startFlight({ x: 0, y: 900, z: 0 }, 0, 30), aim = new Aim(0);
    let most = 0, was = 0, wasPitch = 0;
    for (let i = 0; i < 240; i++) {
      const pilot = { ...idlePilot(), look: { x: i < 60 ? 0.01 : 0, y: i < 60 ? 0.006 : 0 }, roll: i > 120 ? 1 : 0, pitch: i > 120 ? -1 : 0 };
      aim.steer(pilot, s, FRAME);
      for (let k = 0; k < 2; k++) stepFlight(s, pilot, calm, 900);
      aim.follow(s.heading, s.pitch, FRAME);
      if (i > 60) most = Math.max(most, Math.abs(wrap(aim.heading - was)), Math.abs(aim.pitch - wasPitch));
      was = aim.heading; wasPitch = aim.pitch;
    }
    expect(most).toBeLessThan(0.035);
  });
});

import { describe, expect, it } from 'vitest';
import { GLIDER, idlePilot, startFlight, STEP, stepFlight, wrap, type FlightState } from '../src/physics/flightModel';
import { stillAir, windAt } from '../src/physics/wind';
import { ARCHES, DECK, FISHING, PORCH, WAY_HOME } from '../src/story/places';
import { leap, SHOAL } from '../src/story/shoal';
import { SCENES } from '../src/story/session';

describe('the shoal', () => {
  it('always has a few fish in the air, over the water and near its middle', () => {
    for (let t = 0; t < 60; t += 0.4) {
      const up = Array.from({ length: SHOAL.count }, (_, i) => leap(i, t, FISHING)).filter((l) => l !== undefined);
      expect(up.length).toBeGreaterThan(2);
      for (const l of up) {
        expect(l.up).toBeGreaterThanOrEqual(0);
        expect(l.up).toBeLessThanOrEqual(SHOAL.high + 0.01);
        expect(Math.hypot(l.x - FISHING.x, l.z - FISHING.z)).toBeLessThan(SHOAL.radius + SHOAL.long);
      }
    }
  });
});

describe('the first catch', () => {
  const air = stillAir();
  const steer = (s: FlightState, to: { x: number; z: number }, pitch: number) => {
    const off = wrap(Math.atan2(to.x - s.position.x, to.z - s.position.z) - s.heading);
    windAt(s.position, air, WAY_HOME, []);
    stepFlight(s, { ...idlePilot(), roll: Math.max(-1, Math.min(1, -off * 4)), pitch }, air.wind, s.position.y, GLIDER);
  };
  /** Dive to the shoal, pull out over the water, and pass within reach of a leaping fish. */
  const catchOne = () => {
    const s = startFlight({ x: DECK.rail.x, y: 276, z: DECK.rail.z + 4 }, DECK.heading, 11);
    let t = 0;
    for (; t < 90; t += STEP) {
      const d = Math.hypot(FISHING.x - s.position.x, FISHING.z - s.position.z);
      // Spiral down in front of the deck, then level out low
      const want = Math.min(12 + Math.max(0, d - 30) * 0.55, 400);
      steer(s, FISHING, Math.max(-1, Math.min(0.8, (want - s.position.y) / 14 - s.air.y * 0.05)));
      if (s.position.y < 1.2) return { s, t, wet: true, fish: false };
      for (let i = 0; i < SHOAL.count; i++) {
        const l = leap(i, t, FISHING);
        if (l && Math.hypot(l.x - s.position.x, l.up - s.position.y, l.z - s.position.z) < 17) return { s, t, wet: false, fish: true };
      }
    }
    return { s, t, wet: false, fish: false };
  };
  it('is within reach of a glider that dives from the deck', () => {
    const { fish, wet, t } = catchOne();
    expect(wet).toBe(false);
    expect(fish).toBe(true);
    expect(t).toBeGreaterThan(12);
  });
  it('leaves enough speed to reach the warm air and rise to the grotto', () => {
    const { s } = catchOne();
    const [home] = WAY_HOME, door = PORCH.at(0, 3, 5);
    let highest = 0, t = 0;
    for (; t < 90 && highest < door.y + 12; t += STEP) {
      // Straight to the column, then circle inside it
      const d = Math.hypot(home!.x - s.position.x, home!.z - s.position.z);
      const to = d > home!.radius * 0.5 ? home! : { x: s.position.x + Math.sin(s.heading - 0.5) * 20, z: s.position.z + Math.cos(s.heading - 0.5) * 20 };
      steer(s, to, 0.1);
      expect(s.position.y).toBeGreaterThan(1.2);
      highest = Math.max(highest, s.position.y);
    }
    expect(highest).toBeGreaterThan(door.y + 10);
  });
});

describe('the story as a whole', () => {
  it('leads from each scene to one that exists, but for the last', () => {
    const ends = Object.values(SCENES).filter((s) => !(s.next in SCENES)).map((s) => s.next);
    // Act III is being built
    expect(ends).toEqual(['a3_ascent']);
  });
  it('sets the three arches along a climb', () => {
    expect(ARCHES.map((a) => a.at.y)).toEqual([...ARCHES.map((a) => a.at.y)].sort((a, b) => a - b));
  });
});

import { describe, expect, it } from 'vitest';
import { Escort, ESCORT, type Led } from '../src/story/escort';
import { ARCHES, CLIMB, onward } from '../src/story/places';

/** Flies the climb at a steady speed: straight for the arch, or towards the rays while there are some ahead. */
function climb(greets: boolean, speed = 105) {
  const from = CLIMB[1], to = CLIMB[2], escort = new Escort(from, to);
  const v = { x: 0, y: 0, z: 0 }, led: Led = { position: { x: from.x, y: from.y, z: from.z }, heading: 0 }, dt = 1 / 120, met: number[] = [];
  let t = 0, jolt = 0, spread = 0;
  for (; t < 60; t += dt) {
    const p = led.position, at = (greets && escort.next) || to, x = at.x - p.x, y = at.y - p.y, z = at.z - p.z, d = Math.hypot(x, y, z);
    if (at === to && d < 60) break;
    // Vael cannot turn on the spot
    const k = 1 - Math.exp(-1.5 * dt);
    v.x += ((x / d) * speed - v.x) * k; v.y += ((y / d) * speed - v.y) * k; v.z += ((z / d) * speed - v.z) * k;
    p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
    led.heading = Math.atan2(v.x, v.z);
    const was = escort.rays.map((r) => ({ mood: r.mood, vx: r.vx, vy: r.vy, vz: r.vz }));
    if (escort.update(dt, led)) met.push(t);
    escort.rays.forEach((r, i) => { if (r.mood === was[i]!.mood) jolt = Math.max(jolt, Math.hypot(r.vx - was[i]!.vx, r.vy - was[i]!.vy, r.vz - was[i]!.vz) / dt); });
    if (met.length && t - met.at(-1)! > 4) spread = Math.max(spread, ...escort.rays.filter((r) => r.mood === 'joined').map((r) => Math.hypot(r.x - p.x, r.y - p.y, r.z - p.z)));
  }
  return { escort, met, t, jolt, spread };
}

describe('the rays on the first climb', () => {
  it('all come along with a player who flies to them, spread over the climb, with time left for the wheel', () => {
    for (const speed of [50, 75, 105]) {
      const { met, t, spread } = climb(true, speed);
      expect(met).toHaveLength(ESCORT.pods);
      expect(met[1]! - met[0]!).toBeGreaterThan(2);
      expect(t - met[2]!).toBeGreaterThan(4);
      expect(spread).toBeLessThan(60);
    }
  });
  it('are not swept up by flying straight on, and nothing breaks', () => {
    const { met, escort, t } = climb(false);
    expect(met.length).toBeLessThan(ESCORT.pods);
    expect(t).toBeLessThan(59);
    expect(escort.rays.every((r) => Number.isFinite(r.x + r.y + r.z))).toBe(true);
  });
  it('move smoothly, and go away when they are let go', () => {
    const { escort, jolt } = climb(true);
    expect(jolt).toBeLessThan(700);
    escort.leave();
    for (let i = 0; i < 120 * 15; i++) escort.update(1 / 120, { position: ARCHES[1].at, heading: 0 });
    expect(escort.rays.every((r) => r.mood === 'gone' || r.mood === 'deep')).toBe(true);
  });
});

describe('the way round the rock', () => {
  it('leads from one point to the next and never back', () => {
    const p = CLIMB[0].clone(), seen = new Set([onward(CLIMB, p)]);
    for (let i = 0; i < 4000 && p.distanceTo(CLIMB[3]) > 5; i++) {
      p.add(onward(CLIMB, p).clone().sub(p).setLength(4));
      seen.add(onward(CLIMB, p));
    }
    expect([...seen]).toEqual(CLIMB.slice(1));
    expect(p.distanceTo(ARCHES[1].at)).toBeLessThan(6);
  });
});

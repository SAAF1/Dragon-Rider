import { describe, expect, it } from 'vitest';
import { Dancer, type Figure } from '../src/combat/dancer';
import { Fight, fighter } from '../src/combat/fight';
import { idlePilot, rollOver, startFlight, STEP, stepFlight, TUNING, wrap } from '../src/physics/flightModel';
import { stillAir } from '../src/physics/wind';
import type { Collider } from '../src/physics/collider';
import { Flyer } from '../src/play/flyer';
import { rng } from '../src/world/noise';

const OPEN = { nearest: () => false, sweep: () => 1 } as unknown as Collider;

/** A bout against someone who keeps on her tail, fires when they can, and rolls now and then when fire comes. */
function bout(seed: number, seconds = 60) {
  const random = rng(seed), dancer = new Dancer(random), me = startFlight({ x: 0, y: 1800, z: 0 }, 0, 34), flyer = new Flyer(OPEN, { x: 20, y: 1805, z: 60 }, 0, 34, { ...TUNING, thrust: 15, thrustEnds: 70, agile: 1.35, maxLoad: 3.8, bank: 1.19 }), her = flyer.state, calm = stillAir();
  const fight = new Fight(fighter(me), { open: () => 1, sea: () => 0 }), astrid = fighter(her, dancer), wish = idlePilot();
  fight.friendly = true;
  fight.add(astrid);
  dancer.begin('lead');
  const banks: number[] = [], far: number[] = [], figures = new Set<Figure>(), parts: string[] = [];
  let same = 0, longest = 0, side = 0, late = 0;
  for (let t = 0; t < seconds; t += STEP) {
    const q = { position: me.position, velocity: { ...me.air } }, dx = her.position.x - me.position.x, dy = her.position.y - me.position.y, dz = her.position.z - me.position.z, d = Math.hypot(dx, dy, dz);
    const pilot = dancer.think(her, { quarry: q, turn: true, open: () => 1, home: her.position }, STEP);
    if (dancer.rail) { flyer.follow(dancer.rail); dancer.rail = undefined; }
    flyer.begin(STEP * 1.0001);
    if (!flyer.glide(STEP)) while (flyer.step(pilot, () => calm.wind, () => 0)) { /* one step */ }
    const off = wrap(Math.atan2(dx, dz) - me.heading);
    Object.assign(wish, { roll: Math.max(-1, Math.min(1, -off * 2)), pitch: Math.max(-1, Math.min(1, dy / Math.max(d, 20))), beat: me.airspeed < 42 ? 1 : 0 });
    stepFlight(me, wish, calm.wind, 900);
    for (const [f, s] of [[fight.vael, me], [astrid, her]] as const) Object.assign(f.mouth, s.position);
    // Half a second to see it and answer
    late = dancer.plan === 'breathe' ? late + STEP : 0;
    if (late > 0.25 && late < 0.27 && random() < 0.7) rollOver(me, 1);
    fight.update(Math.abs(off) < 0.4 && Math.floor(t * 2) % 2 === 0, STEP);
    banks.push(her.bank); far.push(d); figures.add(dancer.figure);
    const now = Math.sign(her.bank);
    same = now === side ? same + STEP : 0;
    side = now;
    longest = Math.max(longest, same);
    if (parts.at(-1) !== dancer.plan) parts.push(dancer.plan);
  }
  return { fight, astrid, banks, far, figures, longest, parts };
}

describe('the bout with Astrid', () => {
  const all = [1, 2, 3, 4, 5].map((s) => bout(s * 13));
  it('is a dance: every figure is shown, she leans both ways, and no turn lasts for ever', () => {
    expect(new Set(all.flatMap(({ figures }) => [...figures])).size).toBe(5);
    for (const { figures, banks, longest } of all) {
      expect(figures.size).toBeGreaterThan(2);
      expect(Math.max(...banks)).toBeGreaterThan(0.8);
      expect(Math.min(...banks)).toBeLessThan(-0.8);
      expect(longest).toBeLessThan(18);
    }
  });
  it('stays close enough to see her', () => {
    // On the average of all bouts: a single one may drift apart for a while, as luck has it
    const at = (share: number) => all.reduce((sum, { far }) => sum + [...far].sort((a, b) => a - b)[Math.floor(far.length * share)]!, 0) / all.length;
    expect(at(0.5)).toBeLessThan(95);
    expect(at(0.95)).toBeLessThan(260);
  });
  it('gives both of them their chances, and wears nobody down', () => {
    const touched = all.reduce((n, b) => n + (b.astrid.touched ?? 0), 0), parries = all.reduce((n, b) => n + b.fight.parries, 0);
    expect(touched).toBeGreaterThan(5);
    expect(all.reduce((n, b) => n + b.parts.filter((p) => p === 'warn').length, 0)).toBeGreaterThan(8);
    expect(parries).toBeGreaterThan(4);
    for (const { fight, astrid, parts } of all) {
      expect([fight.vael.vigour, astrid.vigour]).toEqual([1, 1]);
      expect(parts).toContain('warn');
    }
  });
});

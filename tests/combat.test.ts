import { describe, expect, it } from 'vitest';
import { Fight, fighter, nose, RULES, type Fighter, type Ground, type Happening } from '../src/combat/fight';
import { Mind, type Senses } from '../src/combat/mind';
import { idlePilot, rollOver, startFlight, STEP, stepFlight, takeBlow, type Pilot, type Vec3 } from '../src/physics/flightModel';
import { rng } from '../src/world/noise';

const CALM = { x: 0, y: 0, z: 0 };
const open: Ground = { open: () => 1, sea: () => 0 };
const between = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

interface Play { fight: Fight; vael: Fighter; seen: Happening[]; closest: number }
/** Fly Vael by `fly` against rivals for some seconds, with the game's own flight model. */
function play(seconds: number, count: number, fly: (f: Fight, t: number, wish: Pilot) => boolean, seed = 1): Play {
  const vael = fighter(startFlight({ x: 0, y: 600, z: 0 }, 0, 30)), fight = new Fight(vael, open), random = rng(seed);
  for (let i = 0; i < count; i++) fight.add(fighter(startFlight({ x: 120 * (i ? 1 : -1), y: 640, z: 260 + i * 40 }, Math.PI, 28), new Mind(random)));
  const seen: Happening[] = [], wish = idlePilot(), dt = 1 / 60;
  let closest = Infinity;
  for (let t = 0; t < seconds; t += dt) {
    const fire = fly(fight, t, Object.assign(wish, idlePilot()));
    for (const f of [vael, ...fight.rivals]) {
      const senses: Senses = { quarry: { position: vael.state.position, velocity: vael.state.air }, turn: fight.mayAttack(f), open: () => 1, home: { x: 0, y: 700, z: 300 } };
      const pilot = f.mind ? f.mind.think(f.state, senses, dt) : wish;
      for (let k = 0; k < 2; k++) stepFlight(f.state, pilot, CALM, f.state.position.y);
      Object.assign(f.mouth, f.state.position);
      if (f !== vael) closest = Math.min(closest, between(f.state.position, vael.state.position));
    }
    fight.update(fire, dt);
    for (const n of fight.news) {
      seen.push({ ...n });
      if (n.push && n.who) takeBlow(n.who.state, n.push.x, n.push.y, n.push.z, n.strength ?? 0);
    }
  }
  return { fight, vael, seen, closest };
}
const count = (p: Play, kind: Happening['kind'], who?: (f?: Fighter) => boolean) => p.seen.filter((n) => n.kind === kind && (!who || who(n.who))).length;
/** Turn after the target and shoot at it, as a player would. */
const chase = (f: Fight, t: number, wish: Pilot): boolean => {
  const { state: s } = f.vael, goal = f.target ?? f.rivals[0];
  if (!goal) return false;
  const to = { x: goal.state.position.x - s.position.x, y: goal.state.position.y - s.position.y, z: goal.state.position.z - s.position.z };
  const off = Math.atan2(Math.sin(Math.atan2(to.x, to.z) - s.heading), Math.cos(Math.atan2(to.x, to.z) - s.heading));
  wish.roll = Math.max(-1, Math.min(1, -off * 2));
  wish.pitch = Math.max(-1, Math.min(1, to.y / 60));
  wish.beat = s.airspeed < 38 ? 1 : 0;
  return Math.abs(off) < 0.4 && Math.floor(t / 0.3) % 2 === 0;
};

describe('a fight in the air', () => {
  it('is brought to Vael by rivals that warn before they breathe', () => {
    const p = play(40, 1, (_, t, wish) => { wish.roll = Math.sin(t * 0.5) * 0.4; return false; });
    expect(count(p, 'warn')).toBeGreaterThanOrEqual(2);
    expect(count(p, 'warn')).toBeLessThanOrEqual(9);
    const first = p.seen.findIndex((n) => n.who === p.vael && (n.kind === 'scorch' || n.kind === 'hit'));
    expect(first).toBeGreaterThan(p.seen.findIndex((n) => n.kind === 'warn'));
  });

  it('can be won by flying after them and shooting, against one and against three', () => {
    for (const [rivals, seconds] of [[1, 60], [3, 170]] as const) {
      const p = play(seconds, rivals, chase, 3);
      expect(count(p, 'beaten'), `${rivals} rivals`).toBe(rivals);
      expect(count(p, 'cleared')).toBe(1);
      expect(p.fight.rivals.every((r) => r.mind!.plan === 'flee')).toBe(true);
    }
  });

  it('never ends for a player who does nothing: Vael drops out for a moment and is let go', () => {
    let downed = 0;
    for (const seed of [1, 2, 3]) {
      const p = play(150, 3, (_, t, wish) => { wish.beat = 0.3; wish.roll = Math.sin(t * 0.2) * 0.2; return false; }, seed), times = count(p, 'downed');
      downed += times;
      expect(times).toBeLessThanOrEqual(5);
      expect(p.vael.state.position.y).toBeGreaterThan(20);
      expect(p.vael.vigour).toBeGreaterThan(0);
    }
    expect(downed).toBeGreaterThanOrEqual(2);
  });

  it('hardly ever brings bodies together', () => {
    const p = play(90, 3, (_, t, wish) => { wish.roll = Math.sin(t * 0.7); return false; });
    expect(count(p, 'bump')).toBeLessThanOrEqual(2);
    expect(p.closest).toBeGreaterThan(3);
  });
});

describe('the rules', () => {
  const pair = () => {
    const vael = fighter(startFlight({ x: 0, y: 500, z: 0 }, 0, 26)), rival = fighter(startFlight({ x: 0, y: 500, z: 50 }, Math.PI, 26), new Mind(rng(2)));
    const fight = new Fight(vael, open);
    fight.add(rival);
    return { vael, rival, fight };
  };

  it('spits one bolt for a tap, and an arc of flame while the key is held', () => {
    const { vael, fight } = pair();
    fight.update(true, STEP);
    fight.update(false, STEP);
    expect(fight.bolts).toHaveLength(1);
    expect(vael.blowing).toBe(false);
    for (let i = 0; i < 60; i++) fight.update(true, 1 / 60);
    expect(vael.blowing).toBe(true);
    for (let i = 0; i < 300; i++) fight.update(true, 1 / 60);
    expect(vael.blowing).toBe(false); // out of breath
    expect(vael.breath).toBeLessThan(0.2);
  });

  it('throws a bolt back at whoever sent it when Vael rolls in time', () => {
    const { vael, rival, fight } = pair();
    fight.bolts.push({ at: { x: 0, y: 500, z: 20 }, going: { x: 0, y: 0, z: -80 }, by: rival, age: 0 });
    vael.state.pitch = 0;
    expect(rollOver(vael.state, 1)).toBe(true);
    for (let i = 0; i < 90; i++) fight.update(false, 1 / 60);
    expect(vael.vigour).toBe(1);
    expect(rival.vigour).toBeLessThan(1);
  });

  it('answers a dive that is pulled out next to a rival', () => {
    const { vael, rival, fight } = pair();
    const s = vael.state;
    s.pitch = -0.8; s.airspeed = 60;
    fight.update(false, 1 / 60);
    s.pitch = -0.1; s.load = 3;
    rival.state.position.z = 25;
    fight.update(false, 1 / 60);
    expect(fight.news.map((n) => n.kind)).toContain('boom');
    expect(rival.vigour).toBeLessThan(0.6);
    expect(rival.mind!.plan).toBe('reel');
  });

  it('throws breath at a target near the nose, and straight ahead otherwise', () => {
    const { vael, rival, fight } = pair();
    Object.assign(rival.state.position, { x: 20, y: 505, z: 60 });
    fight.update(false, 1 / 60);
    expect(vael.aim.x).toBeGreaterThan(0.15);
    Object.assign(rival.state.position, { x: 80, y: 500, z: 5 });
    fight.update(false, 1 / 60);
    expect(vael.aim.x).toBeCloseTo(nose(vael.state).x, 5);
  });

  it('lets rock stop fire', () => {
    const vael = fighter(startFlight({ x: 0, y: 500, z: 0 }, 0, 26)), rival = fighter(startFlight({ x: 0, y: 500, z: 60 }, Math.PI, 26));
    const fight = new Fight(vael, { open: (a, b) => (Math.min(a.z, b.z) < 30 && Math.max(a.z, b.z) > 30 ? 0.5 : 1), sea: () => 0 });
    fight.add(rival);
    fight.update(true, 1 / 60);
    for (let i = 0; i < 90; i++) fight.update(false, 1 / 60);
    expect(fight.bolts).toHaveLength(0);
    expect(rival.vigour).toBe(1);
    expect(RULES.bolt.reach).toBeGreaterThan(0);
  });

  it('lets a rival that waits for its turn set the village on fire, unless it is hit in time', () => {
    const village = { x: 0, y: 300, z: 400 };
    const raid = (strike: boolean) => {
      const vael = fighter(startFlight({ x: 0, y: 340, z: 0 }, 0, 26)), fight = new Fight(vael, open), mind = new Mind(rng(5)), rival = fighter(startFlight({ x: 60, y: 360, z: 200 }, 0, 28), mind);
      fight.add(rival);
      let burnt = false, hit = false;
      for (let t = 0; t < 30 && !mind.razed; t += 1 / 60) {
        const pilot = mind.think(rival.state, { quarry: { position: vael.state.position, velocity: vael.state.air }, turn: false, open: () => 1, home: village, prey: village }, 1 / 60);
        for (let k = 0; k < 2; k++) stepFlight(rival.state, pilot, CALM, rival.state.position.y);
        Object.assign(rival.mouth, rival.state.position);
        if (strike && !hit && mind.plan === 'raze') {
          hit = true;
          fight.bolts.push({ at: { ...rival.state.position }, going: { x: 0, y: 0, z: 1 }, by: vael, age: 0 });
        }
        fight.update(false, 1 / 60);
        burnt ||= rival.blowing;
        if (hit) return { burnt, plan: mind.plan, razed: mind.razed };
      }
      return { burnt, plan: mind.plan, razed: mind.razed };
    };
    expect(raid(false)).toMatchObject({ burnt: true, razed: 1 });
    expect(raid(true)).toEqual({ burnt: false, plan: 'reel', razed: 0 });
  });
  it('takes longer to beat a tough rival', () => {
    const vael = fighter(startFlight({ x: 0, y: 340, z: 0 }, 0, 26)), fight = new Fight(vael, open), rival = Object.assign(fighter(startFlight({ x: 0, y: 340, z: 60 }, 0, 26), new Mind(rng(2))), { tough: 2 });
    fight.add(rival);
    fight.bolts.push({ at: { ...rival.state.position }, going: { x: 0, y: 0, z: 1 }, by: vael, age: 0 });
    fight.update(false, 1 / 60);
    expect(rival.vigour).toBeCloseTo(1 - RULES.bolt.hurts / 2);
  });
});

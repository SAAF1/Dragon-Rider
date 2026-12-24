import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Fight, fighter, type Happening } from '../src/combat/fight';
import type { Flames } from '../src/combat/flames';
import { Tyrant, type TyrantNews } from '../src/combat/tyrant';
import type { Dragon } from '../src/dragon/dragon';
import { Puppet } from '../src/dragon/puppet';
import { idlePilot, startFlight, stepFlight } from '../src/physics/flightModel';
import { STORM_STEPS } from '../src/story/stormStage';

const CALM = { x: 0, y: 0, z: 0 };
/** A dragon without a body: it only goes where it is put. */
function ghost(): Dragon {
  const object = new THREE.Object3D(), mouth = new THREE.Object3D();
  mouth.position.set(0, 2, 6);
  object.add(mouth);
  return { object, bulk: 1, charge: 0, hearth: { heat: 0, time: 0 }, mood: { tired: 0, calm: 0 }, gaze: { anger: 0, droop: 0 }, act() {}, hit() {}, socket: () => mouth, fly(at: { x: number; y: number; z: number; heading: number }) { object.position.set(at.x, at.y, at.z); object.rotation.y = at.heading; } } as unknown as Dragon;
}
const flames = { wake() {} } as unknown as Flames;
const make = () => new (Tyrant as unknown as new (d: Dragon) => Tyrant)(ghost());

function battle(seconds: number, begin: (t: Tyrant) => void, each?: (t: Tyrant, fight: Fight, now: number) => void) {
  const vael = fighter(startFlight({ x: 0, y: 900, z: 0 }, 0, 30)), fight = new Fight(vael, { open: () => 1, sea: () => 0 }), tyrant = make(), seen: Happening[] = [], told: TyrantNews['kind'][] = [], dt = 1 / 30;
  tyrant.put(new THREE.Vector3(0, 915, 120), Math.PI);
  begin(tyrant);
  tyrant.enter(fight);
  for (let t = 0; t < seconds; t += dt) {
    for (let k = 0; k < 4; k++) stepFlight(vael.state, { ...idlePilot(), beat: 0.6, roll: Math.sin(t * 0.3) * 0.3 }, CALM, vael.state.position.y);
    Object.assign(vael.mouth, vael.state.position);
    tyrant.update(vael.state, flames, t, dt);
    told.push(...tyrant.news.map((n) => n.kind));
    fight.update(false, dt);
    seen.push(...fight.news.map((n) => ({ ...n })));
    each?.(tyrant, fight, t);
  }
  return { tyrant, vael, fight, seen, told };
}

describe('Ignis-Maw', () => {
  it('uses all its moves, warns before its fire, and is spent after each', () => {
    const moves = new Set<string>();
    let fire = 0, warned = false, unwarned = 0, spent = 0, was = 'prowl';
    const { seen, told } = battle(150, () => undefined, (t) => {
      moves.add(t.move);
      if (t.who.mind!.plan === 'warn') warned = true;
      if (t.who.blowing) { fire++; if (!warned) unwarned++; } else if (t.move !== 'plume') warned = false;
      if (t.move === 'spent' && was !== 'spent') spent++;
      was = t.move;
    });
    for (const move of ['prowl', 'plume', 'charge', 'gale', 'spent']) expect(moves).toContain(move);
    expect(fire).toBeGreaterThan(30);
    expect(unwarned).toBe(0);
    expect(spent).toBeGreaterThan(5);
    expect(told).toContain('gale');
    expect(seen.some((n) => n.kind === 'warn')).toBe(true);
  });

  it('stays in reach and in sight of a player who flies on', () => {
    let far = 0, n = 0;
    battle(90, () => undefined, (t, fight) => { n++; if (t.puppet.at.distanceTo(fight.vael.state.position as THREE.Vector3) > 230) far++; });
    expect(far / n).toBeLessThan(0.12);
  });

  it('does not fall below the strength that a part of the battle leaves it', () => {
    const { tyrant } = battle(40, (t) => { t.who.least = 0.66; }, (t, fight) => {
      fight.bolts.push({ at: { ...t.who.state.position }, going: { x: 0, y: 0, z: 1 }, by: fight.vael, age: 0 });
    });
    expect(tyrant.who.vigour).toBeCloseTo(0.66, 2);
    expect(tyrant.who.mind!.plan).not.toBe('flee');
  });

  it('flees just ahead along its way, waits for whoever falls behind, and catches its breath where it must', () => {
    const circle = Array.from({ length: 10 }, (_, i) => new THREE.Vector3(Math.sin((i / 10) * 6.283) * 600, 900, 600 - Math.cos((i / 10) * 6.283) * 600));
    let most = 0, spent = 0;
    const { told } = battle(70, (t) => t.flee(circle, 0.05, [0.2, 0.6]), (t, _, now) => {
      if (now > 6) most = Math.max(most, Math.abs(circle[0]!.y - t.puppet.at.y));
      if (t.spent) spent++;
    });
    expect(most).toBeLessThan(25);
    expect(spent).toBeGreaterThan(60);
    expect(told).toContain('ram');
  });
});

describe('a dragon that acts', () => {
  it('flies to its place, turns to face it, and hangs there', () => {
    const p = new Puppet(ghost()), at = new THREE.Vector3(120, 40, -60);
    p.put(new THREE.Vector3(0, 0, 0), 0, 25);
    let jump = 0;
    const before = p.going.clone();
    for (let t = 0; t < 14; t += 1 / 30) {
      p.update({ at, face: 1 }, t, 1 / 30);
      jump = Math.max(jump, p.going.distanceTo(before));
      before.copy(p.going);
    }
    expect(p.at.distanceTo(at)).toBeLessThan(0.5);
    expect(p.attitude.heading).toBeCloseTo(1, 1);
    expect(p.motion.flare).toBeGreaterThan(0.9);
    expect(jump).toBeLessThan(1); // nothing snaps
  });
});

describe('the sky over Act IV', () => {
  it('changes with every beacon', () => {
    for (let i = 1; i < STORM_STEPS.length; i++) {
      const a = STORM_STEPS[i - 1]!, b = STORM_STEPS[i]!;
      expect(Math.abs(a.veil - b.veil) + Math.abs(a.storm - b.storm) + Math.abs(a.key - b.key)).toBeGreaterThan(0.15);
    }
  });
});

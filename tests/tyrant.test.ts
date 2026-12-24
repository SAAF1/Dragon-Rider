import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Fight, fighter, type Happening } from '../src/combat/fight';
import type { Flames } from '../src/combat/flames';
import { Tyrant, type TyrantNews } from '../src/combat/tyrant';
import type { Dragon } from '../src/dragon/dragon';
import { FLAME } from '../src/dragon/ignis';
import { Puppet } from '../src/dragon/puppet';
import { idlePilot, startFlight, stepFlight, wrap } from '../src/physics/flightModel';
import { STORM_STEPS } from '../src/story/stormStage';

const CALM = { x: 0, y: 0, z: 0 };
/** A dragon without a body: it only goes where it is put. */
function ghost(): Dragon {
  const object = new THREE.Object3D(), mouth = new THREE.Object3D();
  mouth.position.set(0, 2, 6);
  object.add(mouth);
  const acts: string[] = [];
  return { object, acts, bulk: 1, weight: 1.75, ahead: (_: string, out: THREE.Vector3) => out.set(Math.sin(object.rotation.y), 0, Math.cos(object.rotation.y)), charge: 0, hearth: { heat: 0, time: 0 }, mood: { tired: 0, calm: 0 }, gaze: { anger: 0, droop: 0 }, act(act: string) { acts.push(act); }, hit() {}, socket: () => mouth, fly(at: { x: number; y: number; z: number; heading: number }) { object.position.set(at.x, at.y, at.z); object.rotation.y = at.heading; } } as unknown as Dragon;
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

describe('the blows of Ignis-Maw', () => {
  const actsOf = (t: Tyrant) => (t.dragon as unknown as { acts: string[] }).acts;
  /** How far its nose is from pointing at the player, level, in radians. */
  const off = (t: Tyrant, q: { x: number; z: number }) => Math.abs(wrap(Math.atan2(q.x - t.puppet.at.x, q.z - t.puppet.at.z) - t.puppet.attitude.heading));

  it('faces the player when its fire comes, however fast they both fly', () => {
    let most = 0, n = 0, near = 99;
    battle(240, () => undefined, (t, fight) => { if (t.who.blowing) { n++; most = Math.max(most, off(t, fight.vael.state.position)); near = Math.min(near, t.puppet.at.distanceTo(fight.vael.state.position as THREE.Vector3)); } });
    expect(near).toBeGreaterThan(18); // and does not fly through them
    expect(n).toBeGreaterThan(30);
    expect(most).toBeLessThan(0.6);
  });

  it('burns only while the neck swings', () => {
    const [from, to] = [FLAME[0] * 1.75, FLAME[1] * 1.75];
    let swung = -1, seen = 0, count = 0;
    battle(120, () => undefined, (t, _, now) => {
      const n = actsOf(t).filter((a) => a.startsWith('sweep')).length;
      if (n !== count) { count = n; swung = now; }
      if (!t.who.blowing) return;
      seen++;
      expect(now - swung).toBeGreaterThan(from - 0.1);
      expect(now - swung).toBeLessThan(to + 0.1);
    });
    expect(seen).toBeGreaterThan(30);
  });

  it('sends one gust for each stroke of its wings, and two strokes once it is angry', () => {
    for (const [vigour, strokes] of [[1, 1], [0.75, 2]] as const) {
      let gales = 0, was = '';
      const { tyrant, told } = battle(150, (t) => { t.who.least = 0.66; }, (t) => {
        t.who.vigour = vigour;
        if (t.move === 'gale' && was !== 'gale') gales++;
        was = t.move;
      });
      const slams = actsOf(tyrant).filter((a) => a === 'slam').length, gusts = told.filter((k) => k === 'gale').length;
      expect(gales).toBeGreaterThan(1);
      // The last gale may still be going on, or have been broken off
      expect(Math.abs(slams - gales * strokes)).toBeLessThanOrEqual(1);
      expect(Math.abs(gusts - slams)).toBeLessThanOrEqual(1);
    }
  });

  it('strikes with its tail in the arches, and over the sea also stops in the way with a gale', () => {
    const circle = Array.from({ length: 10 }, (_, i) => new THREE.Vector3(Math.sin((i / 10) * 6.283) * 600, 900, 600 - Math.cos((i / 10) * 6.283) * 600));
    let turned = 0;
    const run = (least: number) => battle(80, (t) => { t.who.least = least; t.who.vigour = least + 0.2; t.flee(circle, 0.05, []); }, (t, fight) => { if (t.news.some((n) => n.kind === 'spit')) turned = Math.max(turned, off(t, fight.vael.state.position)); Object.assign(fight.vael.state.position, t.ahead(-70)); });
    const arches = Object.assign(run(0.33), { wide: turned }), sea = run(0.012);
    expect(arches.tyrant.part).toBe(2);
    expect(arches.told).not.toContain('gale');
    expect(arches.told.filter((k) => k === 'spit').length).toBeGreaterThan(5);
    expect(arches.seen.some((n) => n.who === arches.vael && n.kind === 'hit')).toBe(true);
    expect(arches.wide).toBeLessThan(0.7); // it has turned round before it spits
    expect(sea.tyrant.part).toBe(3);
    expect(sea.told).toContain('gale');
    const near = battle(60, (t) => { t.who.least = 0.33; t.flee(circle, 0.05, []); }, (t, fight) => Object.assign(fight.vael.state.position, t.ahead(-40)));
    expect(near.told).toContain('lash');
    expect(actsOf(near.tyrant).some((a) => a.startsWith('lash'))).toBe(true);
  });

  it('uses both its blows on the run and tires at every marked place, whatever it is doing there', () => {
    const circle = Array.from({ length: 10 }, (_, i) => new THREE.Vector3(Math.sin((i / 10) * 6.283) * 600, 900, 600 - Math.cos((i / 10) * 6.283) * 600));
    for (const [least, blow] of [[0.33, 'spit'], [0.012, 'gale']] as const) {
      let at = 0, speed = 40;
      const { told, tyrant } = battle(150, (t) => { t.who.least = least; t.who.vigour = least + 0.3; t.flee(circle, 0.05, [0.2, 0.5, 0.8]); }, (t, fight) => {
        // Somebody who follows along the way at a steady pace
        t.who.vigour = least + 0.3;
        at = at || 0.03 * 3770;
        at += speed / 30;
        const a = (at / 3770) * 6.283, s = fight.vael.state;
        Object.assign(s.position, { x: Math.sin(a) * 600, y: 900, z: 600 - Math.cos(a) * 600 });
        Object.assign(s, { heading: Math.PI / 2 - a, airspeed: speed });
      });
      expect(told.filter((k) => k === 'lash').length).toBeGreaterThan(2);
      expect(told.filter((k) => k === blow).length).toBeGreaterThan(2);
      expect(told.filter((k) => k === 'ram').length).toBeGreaterThan(3); // about 6 km, and three places in each 3.8
      expect(tyrant.part).toBe(blow === 'spit' ? 2 : 3);
    }
  });

  it('cannot be broken off before there is a warning to see', () => {
    let soonest = 9, since = 0, move = '';
    battle(150, () => undefined, (t, fight) => {
      if (t.move === 'reel' && move !== 'reel') soonest = Math.min(soonest, since);
      since = t.since; move = t.move;
      t.who.vigour = 1;
      fight.bolts.length = 0;
      fight.bolts.push({ at: { ...t.who.state.position }, going: { x: 0, y: 0, z: 1 }, by: fight.vael, age: 0 });
    });
    expect(soonest).toBeLessThan(3); // it has been broken off at all
    expect(soonest).toBeGreaterThan(0.5);
  });

  it('is hurt far more while it is spent than while it fights, and reels only when it is struck before a blow', () => {
    const lost = { spent: 0, other: 0 }, from = new Set<string>();
    let was = 1, move = 'prowl';
    const n = { spent: 0, other: 0 };
    battle(150, () => undefined, (t, fight) => {
      if (t.move === 'reel' && move !== 'reel') from.add(move);
      const k = t.spent ? 'spent' : 'other';
      lost[k] += was - t.who.vigour; n[k]++;
      move = t.move;
      t.who.vigour = was = 1;
      fight.bolts.length = 0;
      fight.bolts.push({ at: { ...t.who.state.position }, going: { x: 0, y: 0, z: 1 }, by: fight.vael, age: 0 });
    });
    expect(lost.spent / n.spent).toBeGreaterThan(2 * (lost.other / n.other));
    for (const m of from) expect(['plume', 'charge', 'gale', 'lash']).toContain(m);
  });

  it('tells of every blow a second or more before it falls', () => {
    let rising = 0, least = 9;
    battle(150, () => undefined, (t) => {
      if (t.threat > 0 && t.threat < 1) rising += 1 / 30;
      else { if (t.threat === 1 && rising) least = Math.min(least, rising); rising = 0; }
      const at = new THREE.Vector3();
      expect(t.regard(at)).toBeGreaterThanOrEqual(0);
      expect(at.distanceTo(t.puppet.at)).toBeLessThan(40);
    });
    expect(least).toBeGreaterThan(1);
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

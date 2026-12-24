import { describe, expect, it } from 'vitest';
import type { CopyKey } from '../src/core/copy';
import { Collider } from '../src/physics/collider';
import { GLIDER, idlePilot, startFlight, STEP, stepFlight, wrap } from '../src/physics/flightModel';
import { WALK, Walker, type Wish } from '../src/physics/walker';
import { DECK, LEDGE, SHELTER, UPDRAFTS } from '../src/story/places';
import { LANDING } from '../src/story/sets';
import { stillAir, windAt } from '../src/physics/wind';
import { FIGHT, LynxFight, type Flat } from '../src/story/lynxFight';
import { Runner, type Host, type Scene } from '../src/story/runner';
import { parseProgress } from '../src/story/save';

const landingSpot = LEDGE.at(LANDING.x, 0, LANDING.z);

describe('scene runner', () => {
  interface Toy { x: number; dead: boolean; log: string[] }
  const line = 'dialogue.a1_hum.02_kael' as CopyKey;
  const scene = (name: string, next: string): Scene<Toy> => ({
    place: 'hud.altitude_skarhold', objective: 'story.objectives.a1_hum', next,
    begin: (w) => { w.x = 0; w.dead = false; w.log.push(`${name} begins`); },
    end: (w) => void w.log.push(`${name} ends`),
    failed: (w) => w.dead,
    steps: [
      { until: (w) => w.x >= 1, say: [line] },
      { from: (w) => { w.x = 1; w.dead = false; w.log.push(`${name} second half`); }, until: (w) => w.x >= 2 },
    ],
  });
  const start = (first = 'a') => {
    const world: Toy = { x: 0, dead: false, log: [] };
    const host: Host<Toy> = {
      world, say: (l) => l.length && world.log.push('says'), hush: () => undefined,
      started: (id) => void world.log.push(`saves ${id}`), checkpoint: () => void world.log.push('checkpoint'), finished: (next) => void world.log.push(`over, then ${next}`),
    };
    const runner = new Runner({ a: scene('a', 'b'), b: scene('b', 'c') }, first, host);
    const run = (seconds: number) => { for (let i = 0; i < seconds * 20; i++) runner.update(0.05); };
    return { world, runner, run };
  };

  it('plays scenes in order and stops at one that does not exist yet', () => {
    const { world, runner, run } = start();
    run(1);
    expect(runner.phase).toBe('playing');
    world.x = 1; run(0.1); world.x = 2; run(2);
    expect(runner.id).toBe('b');
    world.x = 2; run(3);
    expect(runner.phase).toBe('over');
    expect(world.log).toEqual(['a begins', 'saves a', 'says', 'checkpoint', 'a ends', 'b begins', 'saves b', 'says', 'checkpoint', 'b ends', 'over, then c']);
  });
  it('goes back to the last checkpoint after a failure', () => {
    const { world, runner, run } = start();
    world.dead = true; run(2);
    expect(world.log.filter((l) => l === 'a begins')).toHaveLength(2);
    world.x = 1.5; run(0.1); world.dead = true; run(2);
    expect(runner.failures).toBe(2);
    expect(world.x).toBe(1);
    expect(runner.step).toBe(1);
    expect(world.log.filter((l) => l === 'a begins')).toHaveLength(2);
  });
  it('starts at any scene, for a saved game', () => {
    expect(start('b').world.log[0]).toBe('b begins');
  });
  it('reads saves, and tells missing from broken ones', () => {
    expect(parseProgress(null)).toBeUndefined();
    expect(parseProgress('{"scene":"a1_nest"}')).toEqual({ scene: 'a1_nest' });
    for (const bad of ['', '{', 'null', '{"scene":7}', '{"scene":"constructor"}']) expect(parseProgress(bad)).toBeNull();
  });
});

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** A closed box with its faces outwards. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  const position = [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1];
  const index = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5];
  return { position, index, matrix: IDENTITY };
}

describe('walker', () => {
  const world = new Collider([
    box(-20, -1, -20, 20, 0, 20),
    box(4, 0, -20, 5, 4, 20), // a wall
    box(-20, 0, 6, 3, 0.35, 8), // a low step
    box(-20, 0, 12, 3, 1.3, 12.2), // a railing
  ]);
  const wish = (x: number, z: number, extra: Partial<Wish> = {}): Wish => ({ x, z, run: true, jump: false, ...extra });
  const walker = (x = 0, z = 0) => {
    const w = new Walker(world);
    w.put({ x, y: 0.2, z });
    return w;
  };
  const go = (w: Walker, seconds: number, what: Wish, dt = 1 / 60) => { for (let t = 0; t < seconds; t += dt) w.update(what, dt); };

  it('stands still on the ground', () => {
    const w = walker();
    go(w, 2, wish(0, 0));
    expect(w.grounded).toBe(true);
    expect(w.position.y).toBeCloseTo(0, 1);
    expect(Math.hypot(w.position.x, w.position.z)).toBeLessThan(0.02);
  });
  it('does not tremble, on level ground or on rough, at any number of pictures a second', () => {
    // Bumpy ground, like the floor of the grotto
    const n = 24, position: number[] = [], index: number[] = [];
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) position.push(i - n / 2, 0.22 * Math.sin(i * 1.7 + j * 0.6) + 0.15 * Math.cos(j * 2.3 - i), j - n / 2);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const a = i * (n + 1) + j; index.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1); }
    const rough = new Collider([{ position, index, matrix: IDENTITY }]);
    for (const solids of [world, rough]) for (const rate of [30, 60, 90, 120, 144, 240]) for (let spot = 0; spot < 6; spot++) {
      const w = new Walker(solids);
      w.put({ x: spot * 0.77 - 2, y: 0.5, z: spot * 0.41 + 0.3 });
      go(w, 0.5, wish(0, 0), 1 / rate);
      const y = w.position.y;
      let most = 0;
      for (let i = 0; i < rate; i++) { w.update(wish(0, 0), 1 / rate); most = Math.max(most, Math.abs(w.position.y - y)); }
      expect(most, `at ${rate} pictures a second, spot ${spot}`).toBeLessThan(1e-4);
      expect(w.grounded).toBe(true);
    }
  });
  it('walks and runs at the right pace', () => {
    const slow = walker(), fast = walker();
    go(slow, 1.5, wish(0, -1, { run: false }));
    go(fast, 1.5, wish(0, -1));
    expect(-slow.position.z).toBeCloseTo(WALK.walk * 1.5, 0);
    expect(-fast.position.z).toBeGreaterThan(WALK.run * 1.3);
  });
  it('is stopped by a wall and slides along it', () => {
    const w = walker(2, 0);
    go(w, 2, wish(1, -0.6));
    expect(w.position.x).toBeLessThan(4 - WALK.radius + 0.02);
    expect(w.position.z).toBeLessThan(-4);
  });
  it('steps up and down low ledges without a jump', () => {
    const w = walker(0, 5);
    go(w, 0.4, wish(0, 1));
    expect(w.position.y).toBeCloseTo(0.35, 1);
    go(w, 0.6, wish(0, 1));
    expect(w.position.y).toBeCloseTo(0, 1);
  });
  it('needs a jump to get over a railing', () => {
    const w = walker(0, 10.5);
    go(w, 1, wish(0, 1));
    expect(w.position.z).toBeLessThan(12);
    w.put({ x: 0, y: 0, z: 10.4 });
    go(w, 0.1, wish(0, 1));
    w.update(wish(0, 1, { jump: true }), 1 / 60);
    go(w, 1, wish(0, 1));
    expect(w.position.z).toBeGreaterThan(12.5);
  });
  it('jumps about a metre high, once, and falls off edges', () => {
    const w = walker();
    let top = 0;
    w.update(wish(0, 0, { jump: true }), 1 / 60);
    for (let t = 0; t < 1.5; t += 1 / 60) { w.update(wish(0, 0, { jump: t > 0.2 && t < 0.3 }), 1 / 60); top = Math.max(top, w.position.y); }
    expect(top).toBeGreaterThan(0.95);
    expect(top).toBeLessThan(1.3);
    w.put({ x: 0, y: 0, z: -19 });
    go(w, 1.5, wish(0, -1));
    expect(w.grounded).toBe(false);
    expect(w.position.y).toBeLessThan(-3);
  });
  it('does the same at 20 and at 120 pictures a second', () => {
    const ends = [1 / 20, 1 / 120].map((dt) => { const w = walker(0, 4); for (let i = 0; i < Math.round(1.2 / dt); i++) w.update(wish(0.3, 1), dt); return w.position; });
    expect(Math.hypot(ends[0]!.x - ends[1]!.x, ends[0]!.z - ends[1]!.z)).toBeLessThan(0.25);
  });
});

describe('glider', () => {
  const glide = (seconds: number, pitch: number, lift = 0) => {
    const s = startFlight({ x: 0, y: 1000, z: 0 }, 0, 12);
    for (let t = 0; t < seconds; t += STEP) stepFlight(s, { ...idlePilot(), pitch }, { x: 0, y: lift, z: 0 }, 900, GLIDER);
    return s;
  };
  it('sinks gently with hands off, about 10 m forwards for each metre down, and is quick', () => {
    const s = glide(40, 0);
    expect(s.position.z / (1000 - s.position.y)).toBeGreaterThan(6);
    expect(s.position.z / (1000 - s.position.y)).toBeLessThan(12);
    expect(s.airspeed).toBeGreaterThan(24);
    expect(s.airspeed).toBeLessThan(31);
    expect(glide(2.5, 0).airspeed).toBeGreaterThan(22);
  });
  it('gathers speed again by itself after a slow turn', () => {
    const s = startFlight({ x: 0, y: 1000, z: 0 }, 0, 9);
    for (let t = 0; t < 14; t += STEP) stepFlight(s, { ...idlePilot(), roll: t < 4 ? 1 : 0 }, { x: 0, y: 0, z: 0 }, 900, GLIDER);
    expect(s.airspeed).toBeGreaterThan(22);
  });
  it('cannot climb by itself, however hard the pilot pulls', () => {
    expect(glide(30, 1).position.y).toBeLessThan(985);
  });
  it('rises in an updraft', () => {
    expect(glide(20, 0, 6).position.y).toBeGreaterThan(1040);
  });
});

describe('the glide from the deck to the ledge', () => {
  const [x, y, z] = [landingSpot.x, landingSpot.y, landingSpot.z];
  /** Steer straight at the ledge, and dive only to lose height that is left over. Returns the height above the ledge on arrival. */
  const arrive = (startsAt: number, thermals = [...UPDRAFTS, SHELTER], steer = 1) => {
    const s = startFlight({ x: DECK.rail.x, y: startsAt, z: DECK.rail.z + 3 }, DECK.heading, 11);
    const air = stillAir();
    for (let t = 0; t < 120; t += STEP) {
      const d = Math.hypot(x - s.position.x, z - s.position.z);
      if (d < 10) return s.position.y - y;
      const off = wrap(Math.atan2(x - s.position.x, z - s.position.z) - s.heading);
      const high = s.position.y - y > 5 + d * 0.2;
      windAt(s.position, air, thermals, []);
      stepFlight(s, { ...idlePilot(), roll: Math.max(-1, Math.min(1, -off * 5 * steer)), pitch: high ? -0.6 : 0, flare: d < 40 && high ? 1 : 0 }, air.wind, 200, GLIDER);
    }
    return -999;
  };
  it('reaches the ledge from a late opening, and not too high from an early one', () => {
    for (const from of [283, 275, 262]) {
      expect(arrive(from)).toBeGreaterThan(-1);
      expect(arrive(from)).toBeLessThan(14);
    }
  });
  it('needs the updrafts', () => {
    expect(arrive(275, [])).toBeLessThan(-8);
  });
});

describe('lynx fight', () => {
  const EGG = { x: 0, z: 0 };
  const LAIRS = [{ x: -9, z: -2 }, { x: 0, z: -8 }, { x: 9, z: -3 }];
  const dice = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

  /** A player who watches for crouches, reacts late, and runs over to swing. skill 1 is quick and sure. */
  function play(seed: number, react: number, miss: number) {
    const random = dice(seed);
    const kael: Flat & { heading: number } = { x: 0, z: 1.6, heading: 0 };
    let stun = 0;
    const fight = new LynxFight(EGG, LAIRS, { knocked: () => { stun = 0.7; } }, random);
    const dt = 1 / 30;
    let strike = -1, seen = 0, warned: unknown, t = 0;
    for (; t < 150 && !fight.won && !fight.lost; t += dt) {
      const danger = fight.pack.find((l) => l.mood === 'crouch' || l.mood === 'lunge') ?? fight.pack.find((l) => l.mood === 'recover');
      if (danger !== warned) { warned = danger; seen = 0; }
      seen += dt;
      stun -= dt;
      if (danger && seen > react && stun < 0) {
        const gap = Math.hypot(danger.x - kael.x, danger.z - kael.z);
        const to = Math.atan2(danger.x - kael.x, danger.z - kael.z);
        if (gap > 2) { kael.x += Math.sin(to) * 5 * dt; kael.z += Math.cos(to) * 5 * dt; }
        kael.heading = to;
        if (gap < 2.9 && strike < 0 && random() < 0.25 && fight.swing()) strike = random() < miss ? 99 : 0.18;
      } else if (stun < 0 && Math.hypot(kael.x, kael.z) > 1.7) {
        const home = Math.atan2(-kael.x, -kael.z);
        kael.x += Math.sin(home) * 3 * dt; kael.z += Math.cos(home) * 3 * dt;
      }
      if (strike > 0 && (strike -= dt) <= 0) fight.strike(kael, kael.heading);
      if (strike > 50) strike = -1;
      fight.update(dt, kael);
    }
    return { fight, t };
  }
  const rate = (react: number, miss: number) => Array.from({ length: 60 }, (_, i) => play(i * 97 + 5, react, miss)).filter(({ fight }) => fight.won).length / 60;

  it('is usually won by a slow first-time player, and nearly always by a quick one', () => {
    const [slow, quick] = [rate(0.85, 0.35), rate(0.35, 0.1)];
    expect(slow).toBeGreaterThan(0.5);
    expect(quick).toBeGreaterThan(0.9);
  });
  it('takes a while, but not for ever', () => {
    const times = Array.from({ length: 20 }, (_, i) => play(i * 31 + 7, 0.5, 0.2)).filter(({ fight }) => fight.won).map(({ t }) => t);
    const typical = times.sort((a, b) => a - b)[times.length >> 1]!;
    expect(typical).toBeGreaterThan(20);
    expect(typical).toBeLessThan(90);
  });
  it('is lost after three jostles if nobody defends the egg', () => {
    const count: number[] = [];
    const fight = new LynxFight(EGG, LAIRS, { jostled: (n) => void count.push(n) }, dice(3));
    let t = 0;
    for (; t < 120 && !fight.lost; t += 1 / 60) fight.update(1 / 60, { x: 30, z: 30 });
    expect(count).toEqual([1, 2, 3]);
    expect(t).toBeGreaterThan(10);
  });
  it('always warns with a crouch before a lunge, one lynx at a time', () => {
    const fight = new LynxFight(EGG, LAIRS, {}, dice(11));
    const before = fight.pack.map((l) => l.mood);
    let shortest = Infinity;
    const crouched = fight.pack.map(() => 0);
    for (let t = 0; t < 40; t += 1 / 60) {
      fight.update(1 / 60, { x: 0, z: 1.5 });
      expect(fight.pack.filter((l) => l.mood === 'crouch' || l.mood === 'lunge').length).toBeLessThan(2);
      fight.pack.forEach((l, i) => {
        if (l.mood === 'crouch') crouched[i] = l.time;
        if (l.mood === 'lunge' && before[i] !== 'lunge') { expect(before[i]).toBe('crouch'); shortest = Math.min(shortest, crouched[i]!); }
        before[i] = l.mood;
      });
    }
    expect(shortest).toBeGreaterThan(1);
  });
  it('drives one off with two swings or a single burst, and the burst must reload', () => {
    const fight = new LynxFight(EGG, LAIRS, {}, dice(5));
    for (let t = 0; t < 3; t += 1 / 60) fight.update(1 / 60, { x: 0, z: 30 });
    const [a, b] = fight.pack as unknown as [Flat, Flat];
    const beside = (l: Flat) => ({ x: l.x, z: l.z + 1.5 });
    expect(fight.strike(beside(a), Math.PI)).toBe(1);
    for (let t = 0; t < FIGHT.stagger + 0.1; t += 1 / 60) fight.update(1 / 60, { x: 0, z: 30 });
    fight.strike(beside(a), Math.PI);
    expect(fight.repelled).toBe(1);
    expect(fight.burst(beside(b), Math.PI)).toBe(true);
    expect(fight.repelled).toBe(2);
    expect(fight.burst(beside(b), Math.PI)).toBe(false);
  });
  it('a body in the way takes the lunge instead of the egg', () => {
    let knocked = 0;
    const fight = new LynxFight(EGG, [LAIRS[1]!], { knocked: () => void knocked++ }, dice(9));
    for (let t = 0; t < 14 && !knocked; t += 1 / 60) {
      const l = fight.pack[0]!;
      const d = Math.hypot(l.x, l.z);
      fight.update(1 / 60, { x: (l.x / d) * 1.6, z: (l.z / d) * 1.6 });
    }
    expect(knocked).toBe(1);
    expect(fight.jostles).toBe(0);
  });
  it('in the story, one comes to learn on, the others follow once it is gone, and all stay on the open side', () => {
    const fight = new LynxFight(EGG, [{ x: 0, z: 6.8 }, { x: -5, z: 6.4 }, { x: 5, z: 6 }], {}, dice(21), { dens: LAIRS, arc: 1.15, brink: 7, patient: true });
    const run = (seconds: number, each?: () => void) => { for (let t = 0; t < seconds; t += 1 / 60) { fight.update(1 / 60, { x: 0, z: 30 }); each?.(); } };
    run(20);
    expect(fight.pack.map((l) => l.mood)).toEqual(['watch', 'watch', 'watch']);
    fight.begin();
    const [first, second, third] = fight.pack as unknown as [Flat & { mood: string; lair: Flat }, { mood: string }, { mood: string }];
    run(12, () => {
      expect([second.mood, third.mood]).toEqual(['watch', 'watch']);
      expect(first.z).toBeLessThan(7.01);
      if (first.mood === 'circle') expect(first.z).toBeGreaterThan(-1.6);
    });
    expect(fight.jostles).toBeGreaterThan(0);
    for (let i = 0; i < 2; i++) { run(FIGHT.stagger + 0.1); fight.strike({ x: first.x, z: first.z - 0.5 }, 0); }
    expect(first.mood).toBe('flee');
    expect(LAIRS).toContain(first.lair);
    expect([second.mood, third.mood]).toEqual(['circle', 'circle']);
  });
});

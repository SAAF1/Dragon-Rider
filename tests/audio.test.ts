import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MOODS, SOUNDS, TAKES, track } from '../src/audio/bank';
import { AudioEngine } from '../src/audio/engine';
import {
  busGains, canvasFor, eggPulse, eggRate, falloff, FlightCues, hearFalls, hearSea, hearSkim, hearVillage, lag, letGo, muffled, panOf, pickTake, placeFor, untilBar, windFor, type Ear, type Motion, type Playing,
} from '../src/audio/mixer';
import { findFalls } from '../src/audio/places';
import { DEFAULTS, parseSettings } from '../src/core/settings';
import { SCORE } from '../src/story/foley';
import { SCENES } from '../src/story/session';
import type { Placement } from '../src/world/assets';
import { buildFalls } from '../src/world/terrainWater';

const raw = new URL('../assets/raw/', import.meta.url);
const listing = (folder: string) => JSON.parse(readFileSync(new URL(`${folder}/SOURCES.json`, raw), 'utf8'));
const oggs = (folder: string) => readdirSync(new URL(`${folder}/`, raw)).filter((f) => f.endsWith('.ogg'));
const ear: Ear = { x: 0, y: 0, z: 0, right: { x: 1, y: 0, z: 0 } };

describe('sound files', () => {
  it('gives every sound a file and every file a sound', () => {
    expect([...TAKES.keys()].sort()).toEqual(Object.keys(SOUNDS).sort());
  });
  it('has every piece of music with a place to go round', () => {
    expect(oggs('music').sort()).toEqual(MOODS.map((m) => `${m}.ogg`).sort());
    for (const mood of MOODS) {
      const { url, from, to, bar } = track(mood);
      expect(url).toBeTruthy();
      expect(to - from).toBeGreaterThan(40);
      // It goes round in whole bars, so whatever follows on a bar line fits
      const bars = (to - from) / bar;
      if (!['last_fight', 'tension', 'title'].includes(mood)) expect(Math.abs(bars - Math.round(bars)), mood).toBeLessThan(0.03);
      expect(statSync(new URL(`music/${mood}.ogg`, raw)).size).toBeLessThan(2.5e6);
    }
  });
  it('names a public domain source for every file, and stays under 20 MB', () => {
    const music = listing('music').files, sounds = listing('sounds');
    expect(Object.keys(music).sort()).toEqual(oggs('music').sort());
    expect(sounds.files).toEqual(oggs('sounds').sort());
    const sources = [...Object.values<{ sources: object[] }>(music).flatMap((f) => f.sources), ...sounds.sources];
    for (const s of sources) expect(s).toMatchObject({ page: expect.stringMatching(/^https:/), title: expect.any(String), author: expect.any(String), licence: 'CC0 1.0' });
    const size = [...oggs('music').map((f) => `music/${f}`), ...oggs('sounds').map((f) => `sounds/${f}`)].reduce((sum, f) => sum + statSync(new URL(f, raw)).size, 0);
    expect(size).toBeLessThan(20e6);
    expect(existsSync(raw)).toBe(true);
  });
});

describe('volumes', () => {
  it('are saved with the other settings, and damaged ones fall back', () => {
    const saved = parseSettings('{"volumes":{"music":0,"effects":7,"ambience":"loud"}}').volumes;
    expect(saved).toEqual({ ...DEFAULTS.volumes, music: 0 });
    expect(parseSettings('{"quality":"cinematic"}').volumes).toEqual(DEFAULTS.volumes);
  });
  it('a pause silences the world but leaves some music', () => {
    const volumes = { music: 1, effects: 1, ambience: 1 };
    expect(busGains(volumes, false)).toMatchObject({ effects: 1, ambience: 1 });
    const paused = busGains(volumes, true);
    expect([paused.effects, paused.ambience]).toEqual([0, 0]);
    expect(paused.music).toBeGreaterThan(0.1);
    expect(busGains({ ...volumes, music: 0 }, true).music).toBe(0);
  });
});

describe('places', () => {
  it('fades with distance down to nothing, without a step', () => {
    expect(falloff(3, 5, 100)).toBe(1);
    expect(falloff(10, 5, 100)).toBeCloseTo(0.5);
    expect(falloff(100, 5, 100)).toBe(0);
    let last = 1;
    for (let d = 0; d < 110; d += 0.5) {
      const now = falloff(d, 5, 100);
      expect(now).toBeLessThanOrEqual(last);
      expect(last - now).toBeLessThan(0.1);
      last = now;
    }
  });
  it('pans to the side the sound is on', () => {
    expect(panOf(ear, { x: 50, y: 0, z: 0 })).toBeGreaterThan(0.6);
    expect(panOf(ear, { x: -50, y: 0, z: 0 })).toBeLessThan(-0.6);
    expect(panOf(ear, { x: 0, y: 0, z: 0 })).toBe(0);
  });
  it('finds the waterfalls that the world really builds', () => {
    const fall = { width: 6, path: [[0, 100, 0], [2, 60, 0], [4, 0, 0]] as [number, number, number][] };
    const at = (x: number, scale: number): Placement => ({ position: [x, 0, 0], scale });
    const { object } = buildFalls([{ fall, at: at(0, 1) }, { fall, at: at(900, 2) }]);
    const found = findFalls(object as unknown as THREE.Object3D as never);
    expect(found).toHaveLength(2);
    expect(found[0]!.width).toBeCloseTo(6, 0);
    expect(found[1]!.width).toBeCloseTo(12, 0);
    const near = hearFalls(found, { ...ear, x: -10, y: 50 }), far = hearFalls(found, { ...ear, x: -200, y: 50 });
    expect(near.level).toBeGreaterThan(far.level * 3);
    expect(near.pan).toBeGreaterThan(0.2);
    expect(hearFalls(found, { ...ear, x: -2000 }).level).toBe(0);
    expect(hearFalls([], ear)).toEqual({ level: 0, pan: 0 });
  });
  it('lets sea and village die away', () => {
    expect(hearSea(2)).toBeGreaterThan(0.9);
    expect(hearSea(600)).toBe(0);
    expect(hearVillage(0)).toBe(1);
    expect(hearVillage(700)).toBe(0);
  });
});

describe('time and space', () => {
  it('changes music on the next bar line', () => {
    expect(untilBar(0, 2, 0.5)).toBeCloseTo(0.5);
    expect(untilBar(0.5, 2, 0.5)).toBe(0);
    expect(untilBar(7.1, 2, 0.5)).toBeCloseTo(1.4);
    for (let t = 0; t < 40; t += 0.13) expect(untilBar(t, 1.7143, 0.01)).toBeLessThan(1.7143);
  });
  it('brings thunder later from further away', () => {
    expect(lag(340)).toBeCloseTo(1);
    expect(lag(1700)).toBeCloseTo(5);
    expect(lag(20)).toBeLessThan(0.1);
    expect(lag(9000)).toBe(7);
  });
  it('swallows what is bright inside a cloud', () => {
    expect(muffled(0)).toBe(19000);
    expect(muffled(1)).toBeCloseTo(900);
    expect(muffled(0.5)).toBeLessThan(5000);
  });
  it('hears spray only low and fast over the sea', () => {
    expect(hearSkim(3, 35)).toBeGreaterThan(0.9);
    expect(hearSkim(3, 8)).toBe(0);
    expect(hearSkim(30, 40)).toBe(0);
  });
  it('has a score for every scene of the first three acts', () => {
    expect(Object.keys(SCORE).sort()).toEqual(Object.keys(SCENES).filter((s) => /^a[123]/.test(s)).sort());
  });
});

describe('voices', () => {
  const v = (priority: number, level: number, ends = 1): Playing => ({ priority, level, ends });
  it('uses free places first, then the least important and quietest', () => {
    expect(placeFor([], v(1, 1), 2)).toBe(0);
    expect(placeFor([v(2, 1), v(1, 0.5)], v(2, 0.2), 2)).toBe(1);
    expect(placeFor([v(1, 0.9), v(1, 0.1)], v(1, 0.5), 2)).toBe(1);
  });
  it('refuses what matters less than all that plays', () => {
    expect(placeFor([v(3, 1), v(3, 0.2)], v(1, 1), 2)).toBe(-1);
    expect(placeFor([v(1, 0.8)], v(1, 0.1), 1)).toBe(-1);
  });
  it('lets go of the longest unused sounds first, and never of the newest', () => {
    const items = [['old', 40], ['middle', 30], ['new', 50]] as const;
    expect(letGo(items, 200)).toEqual([]);
    expect(letGo(items, 90)).toEqual(['old']);
    expect(letGo(items, 60)).toEqual(['old', 'middle']);
    expect(letGo(items, 10)).toEqual(['old', 'middle']);
  });
  it('never repeats a take at once, and reaches all of them', () => {
    let last = -1;
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const take = pickTake(4, last, (i * 0.37) % 1);
      expect(take).not.toBe(last);
      expect(take).toBeLessThan(4);
      seen.add(last = take);
    }
    expect(seen.size).toBe(4);
    expect(pickTake(1, 0, 0.9)).toBe(0);
  });
});

describe('flight', () => {
  it('makes wind that grows with speed and whistles only in a dive', () => {
    let last = windFor(0);
    for (let speed = 5; speed <= 80; speed += 5) {
      const now = windFor(speed);
      expect(now.body).toBeGreaterThanOrEqual(last.body);
      expect(now.rush).toBeGreaterThanOrEqual(last.rush);
      expect(now.whistle).toBe(0);
      last = now;
    }
    const level = windFor(50), dive = windFor(50, 1);
    expect(dive.whistle).toBeGreaterThan(0.05);
    expect(dive.rushAt).toBeGreaterThan(level.rushAt);
    expect(dive.body).toBeLessThan(level.body);
    expect(windFor(25, 0, 1).gusts).toBeGreaterThan(windFor(25).gusts);
  });

  it('lets the canvas follow the whole range of a glide', () => {
    const at = (v: number, load = 1) => canvasFor(v, load);
    for (let v = 6; v < 44; v += 4) {
      expect(at(v + 4).level).toBeGreaterThan(at(v).level * 1.04);
      expect(at(v + 4).rate).toBeGreaterThan(at(v).rate);
    }
    expect(at(28, 2).level).toBeGreaterThan(at(28).level * 1.3);
    expect(windFor(28, 0, 0, 1).rush).toBeGreaterThan(windFor(28).rush * 1.3);
  });

  const motion = (m: Partial<Motion>): Motion => ({ position: { x: 0, y: 0, z: 0 }, airspeed: 25, ...m });
  it('hears one push for each beat, and none while gliding', () => {
    const cues = new FlightCues();
    const count = (effort: number, from: number) => {
      let n = 0;
      for (let beat = from; beat < from + 4; beat += 0.02) n += cues.read(motion({ beat, effort }), beat).filter((c) => c === 'beat').length;
      return n;
    };
    expect(count(1, 0.5)).toBe(4);
    expect(count(0.02, 4.5)).toBe(0);
  });
  it('hears wings fold and spread once each time', () => {
    const cues = new FlightCues();
    const run = [0, 0.3, 0.5, 0.44, 0.5, 1, 0.1, 0.6].flatMap((tuck) => cues.read(motion({ tuck }), 0));
    expect(run).toEqual(['fold', 'fold']);
    expect([0.5, 0.35, 0.5].flatMap((flare) => cues.read(motion({ flare }), 0))).toEqual(['flare']);
  });
  it('shouts for joy after a dive and pull-out, but not every time', () => {
    const cues = new FlightCues();
    const dive = (now: number) => [motion({ airspeed: 55, tuck: 1, pitch: -0.8 }), motion({ airspeed: 58, tuck: 0.1, load: 2.6 })].flatMap((m) => cues.read(m, now));
    expect(dive(10)).toContain('joy');
    expect(dive(20)).not.toContain('joy');
    expect(dive(40)).toContain('joy');
    expect(new FlightCues().read(motion({ airspeed: 50, load: 3 }), 0)).not.toContain('joy');
  });
  it('beats faster as the egg warms, without jumps', () => {
    expect(eggRate(1)).toBeGreaterThan(eggRate(0) * 3);
    expect(Math.abs(eggPulse(0.9999) - eggPulse(1))).toBeLessThan(0.05);
    expect(eggPulse(0.22)).toBeCloseTo(1);
  });
});

describe('where there is no sound', () => {
  it('takes every call in silence', () => {
    const audio = new AudioEngine();
    audio.start(DEFAULTS.volumes);
    audio.mood('grotto');
    audio.play('lynx_growl', { x: 1, y: 2, z: 3 });
    audio.vael('joy');
    audio.flight({ position: { x: 0, y: 0, z: 0 }, airspeed: 10 }, 'glider');
    audio.flight(null);
    const egg = audio.egg({ x: 0, y: 0, z: 0 });
    egg.warm(1);
    egg.stop();
    audio.loop('torch_burn').stop();
    audio.pause(true);
    audio.listen({ matrixWorld: { elements: new THREE.Matrix4().elements } });
    expect(audio.report()).toMatchObject({ state: 'none', voices: 0, loops: 0 });
  });
});

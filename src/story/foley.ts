import * as THREE from 'three/webgpu';
import { audio, type Change, type Lasting, type LoopName, type Mood, type OnceName, type Space } from '../audio';
import { COURT_AT } from '../world/academy';
import type { Lynx } from './lynxFight';
import { DECK, GROTTO, LEDGE } from './places';
import { leap, SHOAL } from './shoal';
import type { Stage } from './stage';

/** What the music does now. undefined leaves it to the scene. */
interface Cue extends Change { mood: Mood | null; /** How far forward, 1 by itself. */ level?: number }

const APEX: Cue = { mood: 'awakening', now: true, fade: 0.8, from: 31.6, level: 1.35 };
const hunted = (w: Stage) => !!w.storm?.skirmish.hunted;

/**
 * Which music goes with what happens, scene by scene. It is asked on every step, looks only at how things stand, and is silent where
 * that says more: while the egg breaks, before the bolt, after the ice.
 */
export const SCORE: Readonly<Record<string, (w: Stage) => Cue | undefined>> = {
  a1_hum: () => ({ mood: 'calm_flight' }),
  a1_nest: () => ({ mood: 'grotto', level: 0.8 }),
  // The growl in the dark comes first, then the fight; and when the last lynx is gone, only the hum of the egg
  a1_defend: (w) => (!w.fight || w.fight.patient ? { mood: 'tension', level: 0.55 } : w.fight.repelled < w.fight.pack.length ? { mood: 'fight', fade: 1 } : { mood: null, fade: 4 }),
  a1_hatch: (w) => (w.egg.heat.value > 0.02 ? { mood: null, fade: 1.5 } : { mood: 'grotto', level: w.chick.shown ? 0.9 : 0.6 }),
  a2_tithe: () => ({ mood: 'village_night', level: 1.2 }),
  a2_first_catch: () => ({ mood: 'calm_flight' }),
  a2_growing: () => ({ mood: 'grotto' }),
  a2_lanterns: (w) => ({ mood: 'tension', level: 0.6 + 0.6 * (w.watch?.seen ?? 0) }),
  a2_first_flight: (w) => (w.ride ? { mood: 'soar', now: true, fade: 1.5, level: 1.15 } : { mood: 'grotto', level: 0.5 }),
  a2_raid: (w) => (w.raid && w.routed > 1 ? { mood: null, fade: 5 } : { mood: 'fight', fade: 1.5 }),
  a2_horn: (w) => ({ mood: 'village_night', level: w.ride ? 0.5 : 0.7, fade: 4 }),
  a3_ascent: (w) => (w.hero.position.y < 1440 && w.ride ? { mood: 'calm_flight', level: 0.55 } : { mood: 'academy', now: true, fade: 2 }),
  a3_welcome: () => ({ mood: 'academy', level: 1.2 }),
  a3_trials: (w) => (w.ride ? { mood: 'soar', fade: 2 } : { mood: 'academy', level: 0.75 }),
  a3_armory: () => ({ mood: 'academy', level: 0.6 }),
  a3_spar: (w) => (w.rain.strength > 0.3 ? { mood: 'tension', fade: 5, level: 1.1 } : w.run || w.skirmish.fight ? { mood: 'duel', fade: 1.5 } : { mood: 'academy', level: 0.5 }),
  // Drums on the way down; nothing at all between her and the sky; and with the bolt, everything. The great chord of the piece falls on Vael's roar
  a3_awakening: (w) => {
    if (!w.ride) return { mood: 'title', fade: 6, level: 0.55 };
    if (w.parts.vael.veins > 0.05) return !w.ice.whole && w.ice.heat.value > 0.9 ? { mood: null, fade: 7 } : { mood: 'awakening', now: true, fade: 0.8, from: 31.6, level: 1.35 };
    return w.tempo < 0.97 ? { mood: null, fade: 0.8 } : { mood: 'last_fight', fade: 1.5 };
  },
  // The storm: dread while one searches it, drums while something hunts, and the open sound of wings on every road of golden air
  a4_maelstrom: (w) => ((w.storm?.gale ?? 0) < 0.3 ? { mood: 'calm_flight', level: 0.9 } : { mood: 'tension', fade: 6, level: 1.2 }),
  a4_beacon_1: (w) => (hunted(w) ? { mood: 'fight', fade: 1.5 } : w.storm?.beacons[0]?.lit ? { mood: 'soar', fade: 2, level: 1.1 } : { mood: 'tension', fade: 4 }),
  // Alone on the spire there is only wind and ice, until the fire is lit
  a4_beacon_2: (w) => (w.storm?.spire ? (w.storm.beacons[1]?.lit ? { mood: 'soar', fade: 2 } : { mood: 'tension', fade: 5, level: 0.45 }) : hunted(w) ? { mood: 'fight', fade: 1.5 } : { mood: 'soar', fade: 4 }),
  a4_beacon_3: (w) => (w.storm?.beacons[2]?.lit ? { mood: 'soar', fade: 2, level: 1.15 } : { mood: 'last_fight', fade: 2 }),
  // While Vael drinks, only the lightning speaks. The great chord falls on the new shape's first roar, as it did over the ice
  a4_apex: (w) => {
    const s = w.storm;
    if (!s?.drinks && !s?.heart) return s?.tyrant?.dragon.object.visible ? { mood: 'last_fight', fade: 1 } : s?.skirmish.fight ? APEX : undefined;
    return s.heart ? (s.drinks ? { mood: null, fade: 2.5 } : { mood: 'tension', fade: 3 }) : APEX;
  },
  a4_ignis: (w) => ((w.storm?.tyrant?.calm ?? 0) > 0.02 ? { mood: 'calm_flight', fade: 7 } : { mood: 'last_fight', fade: 1 }),
  a4_dawn: () => ({ mood: 'title', fade: 3, level: 1.1 }),
  a4_open_sky: () => ({ mood: 'calm_flight', fade: 5 }),
};

const V = (stage: 'hatchling' | 'scout' | 'grown', ...calls: string[]) => calls.map((c) => `vael_${stage}_${c}` as OnceName);
const STORM = ['tension', 'thunder', 'thunder_far', 'storm_bolt', 'static', 'storm_drink', 'tempest_start', 'tempest_beam'] as const;
const FIGHT = ['fight', 'ember', 'fire_burst', 'fire_breath', 'strike', 'wing_flare', ...V('grown', 'roar', 'anger', 'worry', 'joy', 'question')] as const;
/** Fetched as each scene begins, so that nothing comes late. Nothing of an act is fetched before that act. */
const NEEDS: Readonly<Record<string, readonly (OnceName | LoopName | Mood)[]>> = {
  a1_hum: ['step_wood', 'glider_open', 'glider_canvas', 'gull', 'murmur', 'leather'],
  a1_nest: ['step_moss', 'hook_throw', 'hook_catch', 'static', 'leather', 'tension'],
  a1_defend: ['torch_burn', 'torch_whoosh', 'lynx_growl', 'lynx_snarl', 'lynx_yelp', 'lynx_hiss', 'lynx_land', 'lynx_climb', 'fire_burst', 'egg_crack', 'static'],
  a1_hatch: ['glade', 'egg_crack', 'egg_hatch', 'static', 'claws_small', 'munch', 'leather', 'vael_hatchling_purr', ...V('hatchling', 'chirp', 'question', 'joy', 'sneeze', 'sigh')],
  a2_tithe: ['murmur', 'step_wood', 'torch_burn'],
  a2_first_catch: ['fish', 'splash', 'gull', 'hook_throw', 'hook_catch', 'skim'],
  a2_growing: ['glade', 'claws_small', 'paw', 'munch', 'static', 'wing_fold', ...V('hatchling', 'beg', 'sulk', 'chirp', 'question', 'joy', 'sneeze'), ...V('scout', 'roar', 'beg')],
  a2_lanterns: ['ray', 'beam', 'watch_horn', 'splash', 'hook_throw', 'hook_catch'],
  a2_first_flight: ['glade', 'paw', 'leather', 'soar', 'gate_pass', 'skim', ...V('scout', 'joy', 'chirp', 'question', 'worry')],
  a2_raid: ['ember', 'fire_burst', 'fire_breath', 'strike', 'timber_burn', 'timber_fall', 'knock'],
  a2_horn: ['horn', 'murmur', 'timber_burn', 'paw', ...V('scout', 'hiss', 'roar', 'sigh')],
  a3_ascent: ['academy', 'cheer', 'paw', 'leather'],
  a3_welcome: ['murmur', 'static', 'paw', ...V('scout', 'question', 'sigh')],
  a3_trials: ['soar', 'gate_stone', 'gate_pass', 'gate_miss', 'medal', 'cheer'],
  a3_armory: ['buckle', 'leather', 'paw', 'wing_fold', ...V('grown', 'chirp')],
  a3_spar: ['duel', 'ember', 'fire_breath', 'fire_burst', 'strike', 'rain', 'thunder', 'thunder_far', 'tension', 'gate_pass'],
  a3_awakening: ['rain', 'static', 'thunder', 'thunder_far', 'storm_bolt', 'awakening', 'ice_groan', 'ice_shatter', 'tempest_beam'],
  a4_maelstrom: ['rain', ...STORM],
  a4_beacon_1: [...STORM, ...FIGHT, 'egg_hatch', 'soar'],
  a4_beacon_2: [...STORM, ...FIGHT, 'soar', 'step_rock', 'torch_whoosh', 'egg_crack', 'egg_hatch', 'leather'],
  a4_beacon_3: [...STORM, ...FIGHT, 'last_fight', 'egg_hatch', 'soar', 'ignis_roar'],
  a4_apex: [...STORM, 'awakening', 'last_fight', 'ignis_roar', 'vael_grown_roar'],
  a4_ignis: [...STORM, ...FIGHT, 'last_fight', 'egg_hatch', 'ignis_roar', 'ignis_pain', 'ignis_calm', 'vael_grown_chirp'],
  a4_dawn: ['title', 'cheer', 'murmur', 'skim', ...V('grown', 'joy', 'roar')],
  a4_open_sky: ['calm_flight', ...V('grown', 'joy')],
};

/** Middle of the seats of the amphitheatre, from which the cadets watch. */
const SEATS = COURT_AT.clone().add(new THREE.Vector3(0, 3, -16));
const near = (from: number, to: number, d: number) => 1 - THREE.MathUtils.smoothstep(d, from, to);
const v = new THREE.Vector3();

/**
 * The ears of the story: watches what the stage shows and makes it heard, so that scenes need to say nothing about footfalls, rain, or
 * a lynx that lands. Only what a scene means by a sound, such as Vael's word at a certain moment, is written there.
 */
export class Foley {
  private scene = '';
  private covered = false;
  private readonly loops = new Map<LoopName, Lasting>();
  /** Counts down to the next sound of a kind that comes now and then. */
  private readonly due = new Map<string, number>();
  /** The last value of things whose change is what is heard. */
  private readonly was = new Map<string, unknown>();
  private readonly last = new THREE.Vector3();
  private strode = 0;
  private flapped = 0;

  constructor(private readonly w: Stage) {
    const { hero } = w;
    hero.on.step = () => {
      audio.play(this.ground(hero.position), hero.position);
      if (Math.random() < 0.12) audio.play('leather', hero.position, { gain: 0.5 });
    };
    hero.on.landed = () => {
      audio.play(this.ground(hero.position), hero.position, { gain: 2.4, speed: 0.85 });
      audio.play('leather', hero.position);
    };
  }

  end(): void {
    for (const loop of this.loops.values()) loop.stop(0.4);
    this.loops.clear();
    audio.cut();
    audio.space('open');
    audio.wrapped(0);
    audio.score(1);
    audio.tone = 1;
  }

  /** covered: the curtain is coming down. Called once per step, after the stage has moved. */
  update(scene: string, covered: boolean, dt: number): void {
    const { w } = this;
    if (scene !== this.scene) {
      this.scene = scene;
      this.was.clear();
      this.due.clear();
      this.last.copy(w.chick.at);
      audio.prepare(...(NEEDS[scene] ?? []));
    }
    // With the curtain comes the end of all that was still on its way. The next scene orders its own before this is asked again
    if (covered && !this.covered) audio.cut();
    this.covered = covered;
    this.play();
    this.place();
    if (covered) return;
    this.vael(dt);
    this.wild(dt);
    this.people(dt);
    this.sky();
    this.gear();
  }

  // ---------------------------------------------------------------- tools

  /** True in the step in which something becomes true. */
  private turns(name: string, now: boolean): boolean {
    const before = this.was.get(name);
    this.was.set(name, now);
    return now && before === false;
  }

  /** True now and then, after between from and to seconds, as long as it is asked. */
  private often(name: string, from: number, to: number, dt: number): boolean {
    const left = (this.due.get(name) ?? from * Math.random()) - dt;
    this.due.set(name, left > 0 ? left : from + Math.random() * (to - from));
    return left <= 0;
  }

  /** Keep a lasting sound going at a level, or end it at 0. */
  private keep(name: LoopName, level: number, at?: THREE.Vector3): void {
    let loop = this.loops.get(name);
    if (level <= 0.01) {
      if (loop) loop.stop(0.6);
      this.loops.delete(name);
      return;
    }
    if (!loop) this.loops.set(name, loop = audio.loop(name, at, 0));
    if (at) loop.move(at);
    loop.level(level);
  }

  private ground(p: THREE.Vector3): 'step_wood' | 'step_moss' | 'step_rock' {
    // A scene that begins on boards may well end on moss
    if (p.distanceTo(GROTTO.origin) < 30 || p.distanceTo(LEDGE.origin) < 60) return 'step_moss';
    return this.w.timber ? 'step_wood' : 'step_rock';
  }

  // ---------------------------------------------------------------- what is heard

  /** Music that follows the story. It steps back while somebody speaks. */
  private play(): void {
    const { w } = this, cue = SCORE[this.scene]?.(w);
    if (!cue) return audio.score(1);
    // Scenes set a tune when they begin; the score has the last word
    const { mood, level = 1, ...change } = cue;
    audio.mood(mood, change);
    audio.score(level * (w.hud.speaking ? 0.8 : 1));
  }

  /** Echoes, and cloud round the head. */
  private place(): void {
    const { w } = this, p = w.hero.position;
    const space: Space = p.distanceTo(GROTTO.origin) < 13 ? 'grotto' : p.distanceTo(LEDGE.origin) < 55 ? 'arch' : p.distanceTo(DECK.spawn) < 45 ? 'cliffs' : p.distanceTo(COURT_AT) < 45 ? 'court' : 'open';
    audio.space(space);
    // Mist lies everywhere, a cloud only round whoever flies through it
    const { smoothstep } = THREE.MathUtils, cloud = w.ride ? smoothstep(w.parts.clouds.thicknessAt(p), 0.05, 0.6) * 0.8 : 0;
    audio.wrapped(Math.max(smoothstep(w.mist, 0.0012, 0.005) * 0.85, cloud));
    this.keep('glade', near(9, 34, p.distanceTo(GROTTO.origin)), GROTTO.origin);
  }

  /** Vael on the ground: feet, wings, food, and the small voices of its moods. */
  private vael(dt: number): void {
    const { w } = this, { chick } = w, { wants, at, size } = chick;
    // It grows a little with every meal, and the voice with it
    audio.tone = audio.stage === 'hatchling' ? 1.06 - 0.36 * Math.min(chick.age, 0.6) : 1;
    if (!chick.shown || w.ride) return void this.last.copy(at);
    // Quick and light while small, slow and heavy later. After a jump to another place it has not walked
    const moved = Math.min(Math.hypot(at.x - this.last.x, at.z - this.last.z), 0.5);
    this.last.copy(at);
    this.strode += moved;
    if (this.strode > Math.max(0.13, 0.75 * size)) {
      this.strode = 0;
      if (size < 0.4) audio.play('claws_small', at, { gain: 0.6 + size * 2, speed: 1.1 - size * 0.6 });
      else audio.play('paw', at, { gain: size * 0.7, speed: 1.25 - 0.25 * size });
    }
    if (this.turns('leapt', !chick.walking) && this.was.get('sprang')) audio.play(size < 0.4 ? 'claws_small' : 'paw', at, { gain: 1.6 });
    this.was.set('sprang', chick.walking && !chick.goal);

    this.flapped -= dt;
    if (wants.flutter > 0.5 && this.flapped <= 0) {
      this.flapped = 0.17 + 0.28 * size;
      audio.play('wing_fold', at, { speed: 1.9 - 0.9 * Math.min(size, 1), gain: 0.25 + 0.5 * size });
    }
    if (this.turns('shakes', wants.shake > 0.35)) audio.play('leather', at, { gain: 1.2 + size, speed: 1.3 - 0.5 * Math.min(size, 1) });
    if (this.turns('eats', wants.peck > 0.5 && !!w.fishAt)) audio.play('munch', at, { speed: 1.25 - 0.35 * size, gain: 0.8 + size });

    const talks = w.hud.speaking;
    if (this.turns('sleeps', wants.curl > 0.5)) audio.vael('sigh', at);
    else if (wants.curl > 0.5 && this.often('sighs', 6, 11, dt)) audio.vael('sigh', at);
    // It smells the fish in Kael's hand, and says so more and more often
    const begs = this.scene === 'a2_growing' && !!w.fishAt && w.fishAt.distanceTo(w.palm()) < 0.3;
    if (begs && !talks && this.often('begs', 2.5, 5.5, dt)) audio.vael(this.due.get('ignored')! > 14 ? 'sulk' : 'beg', at);
    this.due.set('ignored', begs ? (this.due.get('ignored') ?? 0) + dt : 0);
    if (!begs && this.turns('wonders', Math.abs(wants.tilt) > 0.55) && !talks && this.often('asks', 0, 6, dt)) audio.vael('question', at);
    // A stranger with a horn. Not a friend yet
    if (this.scene === 'a2_horn' && this.turns('wary', wants.crouch > 0.2 && !w.horn.object.visible)) audio.vael('hiss', at);
  }

  /** Lynx, fish, rays, and gulls where there is open sea. */
  private wild(dt: number): void {
    const { w } = this, { fight, hero } = w;
    fight?.pack.forEach((lynx, i) => this.lynx(lynx, i));
    if (fight?.pack.some((l) => l.mood === 'circle') && this.often('prowls', 4, 8, dt)) {
      const l = fight.pack.find((l) => l.mood === 'circle')!;
      audio.play('lynx_growl', LEDGE.at(l.x, 0.6, l.z), { gain: 0.5 });
    }
    if (fight) {
      const before = this.was.get('charge') as number | undefined;
      if (before !== undefined && fight.charge < before - 0.5) audio.play('fire_burst', hero.position, { gain: 0.45, speed: 1.3 });
      this.was.set('charge', fight.charge);
    }

    if (w.shoal.visible) {
      for (let i = 0; i < SHOAL.count; i++) {
        const l = leap(i, w.time, w.shoal.centre), up = !!l;
        // Out of the water, and in again
        if (this.was.get(`fish${i}`) !== undefined && this.was.get(`fish${i}`) !== up) audio.play('fish', l ? v.set(l.x, 0, l.z) : (this.was.get(`at${i}`) as THREE.Vector3), { gain: up ? 0.6 : 1 });
        this.was.set(`fish${i}`, up);
        if (l) this.was.set(`at${i}`, new THREE.Vector3(l.x, 0, l.z));
      }
    }
    if (w.rays.visible && this.often('rays', 1.6, 4, dt)) {
      const singer = w.rays.children[Math.floor(Math.random() * w.rays.children.length)];
      if (singer?.visible) audio.play('ray', singer.position);
    }
    if (this.turns('caught', w.caught > 0)) audio.play(w.rays.visible ? 'ray' : 'fish', hero.position, { gain: 1.4 });
    if (this.turns('soaked', w.soaked > 0)) audio.play('splash', hero.position, { gain: 0.8 });
    if ((this.scene === 'a1_hum' || this.scene === 'a2_first_catch') && this.often('gulls', 5, 14, dt)) {
      const a = Math.random() * Math.PI * 2;
      audio.play('gull', v.set(hero.position.x + Math.sin(a) * 55, Math.max(hero.position.y - 20, 15), hero.position.z + Math.cos(a) * 55));
    }

    // The watch: a beam that hums past, and the horn when it has found somebody
    const { watch } = w;
    this.keep('beam', watch?.near ? 0.45 + 0.75 * watch.seen : 0, hero.position);
    if (this.turns('found', !!watch?.caught)) audio.play('watch_horn', DECK.spawn);
  }

  private lynx(l: Lynx, i: number): void {
    const before = this.was.get(`lynx${i}`), at = LEDGE.at(l.x, 0.6, l.z);
    this.was.set(`lynx${i}`, l.mood);
    if (before === undefined || before === l.mood) return;
    if (l.mood === 'arrive') audio.play('lynx_land', at, { delay: 0.7 });
    else if (l.mood === 'lunge') audio.play('lynx_snarl', at, { gain: 0.8 });
    else if (l.mood === 'recover') audio.play('lynx_land', at);
    else if (l.mood === 'flee') {
      audio.play('lynx_hiss', at);
      audio.play('lynx_climb', LEDGE.at(l.lair.x, 1.5, l.lair.z), { delay: 0.9 });
    }
  }

  /** Voices of a village and of an amphitheatre, never close enough for words. */
  private people(dt: number): void {
    const { w } = this, p = w.hero.position, court = near(20, 90, p.distanceTo(COURT_AT));
    const deck = this.scene === 'a2_tithe' || this.scene === 'a2_horn' || this.scene === 'a1_hum' ? near(14, 60, p.distanceTo(DECK.spawn)) : 0;
    // They fall silent for Halvard
    const hushed = this.scene !== 'a1_hum' && w.hud.speaking ? 0.4 : 1;
    this.keep('murmur', Math.max(court * 0.9, deck * 0.8) * hushed, court > deck ? SEATS : DECK.folk[1]!);
    if (this.turns('arrives', w.mounted && court > 0.5) || this.turns('medal', w.stageOf === 'won')) {
      audio.play('cheer', court > 0.5 ? SEATS : p, { gain: court > 0.5 ? 1 : 0.3, delay: 0.5 });
      if (w.stageOf === 'won') audio.play('medal', p);
    }
    if (this.scene === 'a3_welcome' && this.often('cheers', 14, 30, dt)) audio.play('cheer', SEATS, { gain: 0.35 });
    // What the raid has left
    this.keep('timber_burn', this.scene === 'a2_horn' ? 0.5 : 0, v.set(-1610, 285, 508));
  }

  /** Rain, and the static of a storm in Vael's wings. */
  private sky(): void {
    const { w } = this, { veins } = w.parts.vael;
    this.keep('rain', w.rain.strength);
    const at = w.ride ? w.parts.vael.object.position : w.chick.at;
    if (veins > 0.6 && Math.random() < 0.05 * veins) audio.crackle(at, 1 + veins * 0.7);
    if (w.egg.visible && w.egg.heat.value > 0.2 && Math.random() < 0.06) audio.play('egg_crack', w.egg.position, { gain: 0.25 + w.egg.heat.value * 0.4, speed: 1.3 });
    // Tempest-Fire, as long as it burns
    this.keep('tempest_beam', w.tempest.burning && w.pressed?.fire ? 1 : 0, at);
  }

  /** Leather, buckles and cloth. */
  private gear(): void {
    const { w } = this, { hero } = w;
    if (this.turns('kneels', !!hero.still?.startsWith('kneel'))) audio.play('leather', hero.position, { gain: 1.3 });
    if (this.turns('rides', !!w.ride)) audio.play('leather', hero.position, { gain: 2, speed: 0.9 });
    if (this.turns('pulls', (w.ride?.state.load ?? 0) > 2.3)) audio.play('leather', hero.position, { gain: 1.2, speed: 0.85 });
    const worn = w.winnings.gear.length, before = this.was.get('worn') as number | undefined;
    if (before !== undefined && worn > before) audio.play('buckle', w.chick.at, { gain: 1.4, delay: 0.7 });
    this.was.set('worn', worn);
  }
}


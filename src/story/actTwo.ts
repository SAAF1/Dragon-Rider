import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import type { CopyKey } from '../core/copy';
import { STORY_MOODS } from '../light/moods';
import { FOOT_KEYS, KEYS, STEER_KEYS } from '../play/controls';
import { ARCHES, CHASM, CLEFT, DECK, FISHING, GROTTO, PORCH, SKIM, UPSTREAM, WAY_HOME } from './places';
import { converse } from './converse';
import { lines } from './talk';
import type { Hint, Scene, Step } from './runner';
import { FLAME, type Stage } from './stage';

const LAUNCH: Hint = { text: 'tutorial.glider_launch', keys: FOOT_KEYS.jump };
const THROW: Hint = { text: 'hud.grapple_prompt', keys: FOOT_KEYS.tool };
const FEED: Hint = { text: 'tutorial.feed', keys: FOOT_KEYS.use };
const MOUNT: Hint = { text: 'hud.mount_prompt', keys: FOOT_KEYS.use };

const overWater = FISHING.clone().setY(9);
const door = PORCH.at(0, 3, 5);
/** From the nest towards the pool. */
const TO_WATER = GROTTO.turn + Math.PI;
const g = (x: number, y: number, z: number) => GROTTO.at(x, y, z);

/** The village listens in a half circle: Halvard with his back to the sea, Kael in the gap between the others. */
const HALL = new THREE.Vector3(-1600.5, 283.4, 522.6), LISTENS = new THREE.Vector3(-1601.1, 283.4, 519.9);
const CROWD = [new THREE.Vector3(-1602.9, 283.4, 521.2), new THREE.Vector3(-1598.9, 283.4, 520.7)] as const;
const facing = (from: THREE.Vector3, to: THREE.Vector3) => Math.atan2(to.x - from.x, to.z - from.z);

const a2_tithe: Scene<Stage> = {
  place: 'hud.altitude_skarhold', objective: 'story.objectives.a2_tithe', next: 'a2_first_catch',
  begin(w) {
    w.clear('world');
    w.egg.visible = false;
    w.dressDeck();
    w.blowUp([]);
    w.crowded();
    w.gather({ who: 'villager_a', at: CROWD[0], facing: HALL, clip: 'listen' }, { who: 'halvard', at: HALL, facing: LISTENS, clip: 'idle' }, { who: 'villager_b', at: CROWD[1], facing: HALL, clip: 'listen' });
    w.hero.put(LISTENS, facing(LISTENS, HALL));
    w.hero.glider.object.visible = false;
    w.set(STORY_MOODS.village_evening, DECK.heading + 0.7, 'village_night');
    // The lantern on the crane, and hearths behind it
    w.glow = { at: new THREE.Vector3(-1602.7, 286.3, 529.2), colour: FLAME, strength: 4, size: 0.5 };
  },
  // Off the edge without wings: back to the deck
  failed: (w) => w.hero.position.y < DECK.spawn.y - 25,
  steps: [
    converse(lines('a2_tithe', 1, 9), () => ({ from: new THREE.Vector3(-1597, 285, 516) })),
    // What Kael thinks of it is for nobody else
    converse(lines('a2_tithe', 10), () => ({ from: new THREE.Vector3(-1597, 285, 516), opening: 'face' }), {
      enter(w) {
        // Halvard has said what he came to say. The others stay, and go on worrying
        w.people.get('halvard')!.goal = { to: new THREE.Vector3(-1606.5, 283.4, 519.5) };
        const [a, b] = [w.people.get('villager_a')!, w.people.get('villager_b')!];
        a.gaze.at = undefined;
        b.goal = { to: new THREE.Vector3(-1601.6, 283.4, 522), facing: facing(CROWD[1], a.at) };
      },
    }),
    {
      enter(w) { w.hero.glider.object.visible = true; },
      goal: () => DECK.rail,
      until: (w, t) => t > 1 && w.near(DECK.rail, 4),
    },
  ],
};

const a2_first_catch: Scene<Stage> = {
  place: 'hud.altitude_cloudsea', objective: 'story.objectives.a2_first_catch', next: 'a2_growing',
  begin(w) {
    w.clear('world');
    w.egg.visible = false;
    w.timber = true;
    w.blowUp(WAY_HOME);
    w.shoal.begin(FISHING);
    w.hero.put(DECK.spawn, DECK.heading);
    w.hero.mayGlide = true;
    w.hero.perch = PORCH.at(0, 1, 2);
    w.glow = undefined;
    w.set(STORY_MOODS.hum, 2.2, 'calm_flight');
    audio.prepare('hook_throw', 'hook_catch', 'grotto');
  },
  // Into the surf
  failed: (w) => w.soaked > 1 || (w.hero.mode === 'walk' && w.height < 1.1),
  steps: [
    {
      say: lines('a2_first_catch', 1, 2),
      goal: (w) => (w.hero.walker.grounded && !w.near(DECK.rail, 3) ? DECK.rail : overWater),
      hint: () => LAUNCH,
      until: (w) => w.hero.mode === 'glide',
    },
    {
      say: lines('a2_first_catch', 3, 3),
      goal: (w) => w.prey ?? overWater,
      hint: (w) => (w.hero.mode === 'walk' ? LAUNCH : w.prey ? THROW : { text: 'tutorial.glider_steer', keys: STEER_KEYS }),
      until: (w) => w.caught > 0,
    },
    {
      say: lines('a2_first_catch', 4),
      enter: () => audio.stage = 'hatchling',
      goal: () => door,
      hint: (w) => (w.near(door, 60) ? { text: 'hud.land_prompt', keys: KEYS.flare } : undefined),
      until: (w) => w.near(door, w.hero.mode === 'walk' ? 14 : 7),
    },
  ],
};

/** How grown Vael is after each meal. */
const AGES = [0.05, 0.16, 0.32, 0.55, 1] as const;

/** Vael comes to Kael, begs, and leaps for what is thrown. Then days pass and Vael is bigger. */
function meal(n: 1 | 2 | 3 | 4, before: readonly CopyKey[], after: readonly CopyKey[]): Step<Stage>[] {
  let thrown = new THREE.Vector3(), from = new THREE.Vector3();
  const beg = (w: Stage, t: number) => {
    const { chick, hero } = w, palm = w.palm(), gap = Math.hypot(chick.at.x - hero.position.x, chick.at.z - hero.position.z), want = chick.nose + 0.9;
    w.fishAt = palm;
    chick.watch = palm;
    // Close, but never on Kael's toes
    if (!chick.walking && gap > want + 0.7) chick.goal = hero.position.clone().lerp(chick.at, want / gap).setY(chick.at.y);
    if (chick.goal && gap < want) chick.goal = undefined;
    chick.wants.tilt = Math.sin(t * 1.4) > 0.3 ? 0.8 : Math.sin(t * 1.4) < -0.5 ? -0.7 : 0;
    chick.wants.flutter = Math.sin(t * 0.9 + 1) > 0.8 ? 0.6 : 0;
  };
  const close = (w: Stage) => Math.hypot(w.chick.at.x - w.hero.position.x, w.chick.at.z - w.hero.position.z) < w.chick.nose + 2.6;
  return [
    {
      say: before,
      enter(w) {
        w.chick.age = AGES[n - 1]!;
        w.fish.rotation.set(0.1, 0, 0);
      },
      update(w, dt, t) {
        w.dim = Math.max(0, w.dim - dt / 0.7);
        beg(w, t);
      },
      goal: (w) => w.chick.at.clone().setY(w.chick.at.y + 0.6 + w.chick.size * 2),
      hint: (w) => (close(w) ? FEED : undefined),
      until: (w, t) => t > 1 && close(w) && w.feet.use,
    },
    {
      say: after,
      enter(w) {
        const { chick, hero } = w;
        from = w.palm();
        // Off to one side, so that Vael has to jump for it, but clear of the walls
        const a = hero.heading + (n % 2 ? 0.75 : -0.75), long = 2.2 + chick.nose;
        thrown = hero.position.clone().add(new THREE.Vector3(Math.sin(a) * long, 0, Math.cos(a) * long));
        const middle = g(0, 0, 0.6), out = thrown.distanceTo(middle);
        if (out > 3.6) thrown.lerp(middle, 1 - 3.6 / out);
        thrown.y = GROTTO.origin.y + 0.05;
        audio.play('step_grass', from);
      },
      update(w, dt, t) {
        const { chick } = w;
        const k = Math.min(t / 0.75, 1);
        const mouth = chick.mouth(new THREE.Vector3());
        w.fishAt = t < 0.75 ? from.clone().lerp(thrown, k).add(new THREE.Vector3(0, Math.sin(k * Math.PI) * 1.5, 0)) : t < 2 ? mouth : undefined;
        w.fish.rotation.x = t < 0.75 ? t * 8 : 0.2;
        chick.watch = t < 0.75 ? w.fishAt : w.hero.middle.clone();
        if (t >= 0.3 && t - dt < 0.3) {
          // Lands with its jaws, not its middle, on the fish
          const way = thrown.clone().sub(chick.at).setY(0), far = way.length();
          chick.pounce(thrown.clone().sub(way.multiplyScalar(Math.min(chick.nose * 0.8, far) / Math.max(far, 0.01))));
          audio.vael('chirp', chick.at);
        }
        chick.wants.tilt = 0;
        chick.wants.gape = t < 0.85 ? 1 : t < 2.4 && Math.sin(t * 14) > 0 ? 0.6 : 0;
        chick.wants.peck = t > 0.8 && t < 1.3 ? 1 : 0;
        chick.wants.flutter = t > 2.4 && t < 3.6 ? 0.8 : 0;
        if (n === 2 && t >= 2.6 && t - dt < 2.6) {
          // Too much at once: a sneeze full of sparks
          w.spark(mouth, 70, 1.8);
          audio.play('vael_hatchling_sneeze', chick.at);
        }
        if (n === 3 && t > 2.6 && t < 5 && !chick.walking) chick.goal = g(Math.sin(t * 2.4) * 2.6, 0.03, Math.cos(t * 2.4) * 2.6 + 0.5);
        // Days pass, except before the last and greatest change, which Kael sees
        if (n < 4 && t > 4 && !w.hud.speaking) w.dim = Math.min(1, w.dim + dt / 0.6);
      },
      until: (w, t) => (n < 4 ? w.dim >= 1 : t > 4 && !w.hud.speaking),
    },
  ];
}

const a2_growing: Scene<Stage> = {
  place: 'ui.roost.sanctuary_title', objective: 'story.objectives.a2_growing', next: 'a2_first_flight',
  begin(w) {
    w.clear('grotto');
    w.egg.visible = false;
    w.hero.put(g(0.6, 0, 5.4), TO_WATER);
    w.chick.put(g(-0.4, 0.03, 0.8), GROTTO.turn, AGES[0]);
    // Warm afternoon through the falls
    w.shaft(g(0.2, 0, 1.6));
    w.set(STORY_MOODS.hatched, CLEFT, 'grotto');
    audio.stage = 'hatchling';
    audio.prepare('vael_hatchling_chirp', 'vael_hatchling_sneeze', 'vael_scout_roar', 'vael_scout_joy');
  },
  steps: [
    ...meal(1, lines('a2_growing', 1, 1), []),
    ...meal(2, [], lines('a2_growing', 2, 2)),
    ...meal(3, lines('a2_growing', 3, 3), []),
    ...meal(4, lines('a2_growing', 4, 4), []),
    {
      // The last step to a scout, in full view
      enter(w) {
        w.chick.goal = g(0, 0.03, -1.6);
        w.hero.still = 'idle';
        w.hero.walker.put(g(1.6, 0, 5.6), TO_WATER + 0.2);
        w.hero.camera.shot = { from: g(3.3, 1.7, 5.9), at: g(-0.5, 1.4, 0) };
      },
      update(w, dt, t) {
        const { chick } = w;
        chick.watch = w.hero.middle.clone();
        chick.wants.crouch = t < 2.2 ? 0.7 : 0;
        chick.wants.shake = t > 1.4 && t < 2.6 ? 0.7 : 0;
        if (t > 2.2) chick.age = 1;
        chick.wants.flutter = t > 3.2 && t < 6.2 ? 1 : 0;
        chick.wants.gape = t > 4.6 && t < 5.8 ? 1 : 0;
        if (t > 2 && t < 4 && Math.random() < dt * 16) w.spark(chick.at.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, 0.4 + Math.random() * chick.size, (Math.random() - 0.5) * 3)), 6, 1.4);
        if (t >= 4.6 && t - dt < 4.6) {
          audio.stage = 'scout';
          audio.vael('roar', chick.at);
          w.hud.tell('ui.roost.grown_title');
        }
      },
      until: (_, t) => t > 7,
    },
    converse(lines('a2_growing', 5), () => ({ from: g(3.6, 1.6, 3), lamp: 0.8 })),
  ],
  end: (w) => { w.hero.still = w.hero.camera.shot = undefined; },
};

/** Through an arch: close to its middle, from whichever side. */
const through = (n: 0 | 1 | 2) => (w: Stage) => w.near(ARCHES[n].at, ARCHES[n].radius * 1.05);
const aloft = (w: Stage, at: THREE.Vector3, heading: number) => {
  w.clear('world');
  w.egg.visible = false;
  w.glow = undefined;
  w.takeWing(at, heading, [UPSTREAM]);
  w.crowded();
  w.set(STORY_MOODS.first_flight, 1.1, 'calm_flight');
  audio.stage = 'scout';
};
/** A little way back from an arch, on the far side of it, to go on from. */
const past = (n: 0 | 1) => {
  const { at, heading } = ARCHES[n], next = ARCHES[n + 1]!.at;
  void heading;
  return [at.clone(), Math.atan2(next.x - at.x, next.z - at.z)] as const;
};

const a2_first_flight: Scene<Stage> = {
  place: 'hud.altitude_arches', objective: 'story.objectives.a2_first_flight', next: 'a2_raid',
  begin(w) {
    w.clear('grotto');
    w.egg.visible = false;
    w.hero.put(g(2.2, 0, 5.8), TO_WATER + 0.3);
    w.chick.put(g(-0.6, 0.03, -1.2), GROTTO.turn + 0.25, 1);
    w.shaft(g(0.6, 0, 1.4));
    w.set(STORY_MOODS.first_flight, CLEFT, 'grotto');
    audio.stage = 'scout';
    audio.prepare('calm_flight', 'wing_beat');
    w.callDrakes();
  },
  steps: [
    // Asked, and not told: the talk waits for what Vael thinks of it
    converse(lines('a2_first_flight', 1, 1), () => ({ from: g(4, 1.6, 2.5), lamp: 0.9, opening: 'two' })),
    {
      update(w) {
        // Lies down to be climbed on when Kael comes near
        const near = w.near(w.chick.at, 5);
        w.chick.watch = w.hero.middle.clone();
        w.chick.wants.crouch = near ? 0.75 : 0;
        w.chick.wants.tilt = near ? 0 : 0.5;
      },
      goal: (w) => w.chick.at.clone().setY(w.chick.at.y + 2.6),
      hint: (w) => (w.near(w.chick.at, 3.8) ? MOUNT : undefined),
      until: (w, t) => t > 1 && w.near(w.chick.at, 3.8) && w.feet.use,
    },
    {
      update: (w, dt) => { w.dim = Math.min(1, w.dim + dt / 0.5); w.hero.still = 'idle'; },
      until: (w) => w.dim >= 1,
    },
    {
      from: () => undefined,
      say: lines('a2_first_flight', 2, 2),
      enter(w) {
        aloft(w, PORCH.at(0, 6, 12), 1.2);
        w.dim = 1;
        w.showGate(ARCHES[0]);
      },
      update: (w, dt) => { w.dim = Math.max(0, w.dim - dt / 0.7); },
      goal: () => ARCHES[0].at,
      hint: (_) => ({ text: 'tutorial.flap', keys: KEYS.beat }),
      until: through(0),
    },
    {
      from: (w) => aloft(w, ...past(0)),
      say: lines('a2_first_flight', 3, 3),
      enter(w) { audio.vael('joy', w.hero.position); w.showGate(ARCHES[1]); },
      goal: () => ARCHES[1].at,
      hint: (w) => (w.flying!.position.y < 700 ? { text: 'tutorial.climb', keys: [KEYS.up[0]] } : { text: 'tutorial.bank', keys: [KEYS.left[0], KEYS.right[0]] }),
      until: through(1),
    },
    {
      from: (w) => aloft(w, ...past(1)),
      enter(w) { audio.vael('chirp', w.hero.position); w.showGate(ARCHES[2]); },
      goal: () => ARCHES[2].at,
      until: through(2),
    },
    {
      say: lines('a2_first_flight', 4, 4),
      enter(w) { w.showGate(); w.skimmed = 0; },
      goal: () => SKIM,
      hint: () => ({ text: 'tutorial.dive', keys: [KEYS.tuck[0]] }),
      until: (w) => w.skimmed > 2.5,
    },
    {
      say: lines('a2_first_flight', 5),
      enter: (w) => audio.vael('worry', w.hero.position),
      goal: () => DECK.rail,
      until: (w, t) => t > 5 && !w.hud.speaking,
    },
  ],
};

const SPIT: Hint = { text: 'tutorial.breath', keys: KEYS.breath }, ARC: Hint = { text: 'tutorial.breath_charge', keys: KEYS.breath }, LOCK: Hint = { text: 'tutorial.lock_on', keys: KEYS.lock };
const PARRY: Hint = { text: 'tutorial.gust', keys: KEYS.gust };

const a2_raid: Scene<Stage> = {
  place: 'hud.altitude_skarhold', objective: 'story.objectives.a2_raid', next: 'a2_horn',
  begin(w) {
    w.clear('world');
    w.egg.visible = false;
    w.glow = undefined;
    w.takeWing(PORCH.at(0, 8, 16), 0.42, [CHASM]);
    w.set(STORY_MOODS.raid, 1.1, 'fight');
    audio.stage = 'scout';
    audio.prepare('fight', 'torch_whoosh', 'vael_grown_roar', 'vael_grown_anger', 'vael_grown_worry');
    w.callDrakes();
  },
  update: (w) => void w.startRaid(),
  steps: [
    {
      // Up out of the chasm, with fire overhead
      say: lines('a2_raid', 1, 3),
      hint: (w) => (w.raid?.notice.incoming ? PARRY : { text: 'tutorial.flap', keys: KEYS.beat }),
      until: (w) => !!w.raid && (w.hero.position.y > 270 || w.worn > 0),
    },
    {
      say: lines('a2_raid', 4, 4),
      hint: (w) => (w.raid!.notice.incoming ? PARRY : w.worn < 0.2 ? SPIT : ARC),
      until: (w) => w.routed > 0,
    },
    {
      say: lines('a2_raid', 5, 6),
      enter: (w) => audio.vael('roar', w.hero.position),
      hint: (w) => (w.raid!.notice.incoming ? PARRY : LOCK),
      until: (w) => w.routed > 1,
    },
    {
      say: lines('a2_raid', 7),
      enter(w) { audio.vael('joy', w.hero.position); },
      until: (w, t) => t > 5 && !w.hud.speaking,
    },
  ],
};

/** Everyone on the fishers' deck, seen from the rock wall with the evening sky behind them. */
const ELDER = new THREE.Vector3(-1603.2, 283.4, 520), HERO_STANDS = new THREE.Vector3(-1600.7, 283.4, 520.4), VAEL_LANDS = new THREE.Vector3(-1597, 283.45, 522.9);
const onDeck = (w: Stage) => {
  w.clear('world');
  w.egg.visible = false;
  w.timber = true;
  w.crowded();
  w.hero.glider.object.visible = false;
  w.hero.put(HERO_STANDS, facing(HERO_STANDS, ELDER));
  w.hero.still = 'idle';
  w.hero.glider.object.visible = false;
  w.chick.put(VAEL_LANDS, facing(VAEL_LANDS, ELDER), 1);
  w.gather({ who: 'halvard', at: ELDER, facing: HERO_STANDS, clip: 'talk' }, { who: 'villager_b', at: new THREE.Vector3(-1598.7, 283.4, 519), facing: HERO_STANDS, clip: 'listen' });
  w.set(STORY_MOODS.after_raid, DECK.heading + 1.9, 'village_night');
  // A torch on the hall's wall, behind whoever looks
  w.glow = { at: new THREE.Vector3(-1608, 287, 513), colour: FLAME, strength: 20, size: 3 };
};

const a2_horn: Scene<Stage> = {
  place: 'hud.altitude_skarhold', objective: 'story.objectives.a2_horn', next: 'a3_ascent',
  begin(w) {
    w.clear('world');
    w.egg.visible = false;
    w.glow = undefined;
    w.takeWing(new THREE.Vector3(-1470, 330, 770), DECK.heading + Math.PI);
    w.set(STORY_MOODS.village_evening, 1.1, 'calm_flight');
    audio.stage = 'scout';
  },
  steps: [
    {
      goal: () => DECK.rail,
      hint: (w) => (w.near(DECK.rail, 130) ? { text: 'tutorial.land', keys: KEYS.flare } : undefined),
      until: (w) => w.near(DECK.rail, w.flying!.flare > 0.4 ? 42 : 20),
    },
    { update: (w, dt) => { w.dim = Math.min(1, w.dim + dt / 0.5); }, until: (w) => w.dim >= 1 },
    converse(lines('a2_horn', 1), (w) => ({
      from: new THREE.Vector3(-1603.3, 285, 516.2), hold: true, lamp: 1.2,
      // Past Halvard to the two whom he has to judge
      wide: { from: (t) => new THREE.Vector3(-1605.4 + t * 0.03, 285.45, 518.5), at: new THREE.Vector3(-1598.6, 284.7, 521.9), fov: 46, hand: 0.5 },
      // Low and wary, until the old man says what the two of them are
      acts: { '04': () => { w.chick.wants.crouch = 0; } },
    }), {
      from: () => undefined,
      enter(w) { onDeck(w); w.dim = 1; w.chick.wants.crouch = 0.45; },
      update(w, dt) { w.dim = Math.max(0, w.dim - dt / 0.7); },
    }),
    {
      // The great brass horn. Everybody turns, and Vael answers it
      enter(w) {
        const elder = w.people.get('halvard')!, bell = () => elder.face.add(new THREE.Vector3(0, 0.6, 0));
        elder.gaze.at = undefined;
        w.has('halvard', 'horn');
        w.performance.look('villager', bell);
        w.performance.look('kael', bell);
        w.performance.look('vael', bell);
      },
      update(w, dt, t) {
        const once = (at: number) => t >= at && t - dt < at, elder = w.people.get('halvard')!;
        w.horn.object.visible = t > 0.5 && t < 4.5;
        if (once(0.6)) w.director.show({ from: elder.face.add(new THREE.Vector3(1.1, -0.6, 1.8)), at: () => elder.face.add(new THREE.Vector3(0.1, 0.2, 0)), fov: 36, hand: 0.7 });
        if (once(1.55)) audio.play('horn', ELDER);
        // Those who hear it: Kael looks up, and Vael bows to it before answering
        if (once(3)) w.performance.picture('kael', 'halvard', 'close');
        if (t > 1.8 && t < 4.2) w.chick.wants.crouch = 0.5;
        if (once(4.3)) w.performance.picture('vael', 'kael', 'vael');
        if (once(6)) w.director.show({ from: (s) => new THREE.Vector3(-1605.6, 285.5 + s * 0.12, 518.4), at: new THREE.Vector3(-1598.4, 285.7, 522), fov: 52, hand: 0.4 });
        if (once(4.4)) audio.vael('roar', w.chick.at);
        if (t < 4.2) return;
        Object.assign(w.chick.wants, { crouch: 0, flutter: 1, gape: t < 6.4 ? 1 : 0 });
      },
      until: (_, t) => t > 9,
    },
  ],
  end: (w) => { w.performance.release(0); w.hero.still = undefined; w.horn.object.visible = false; },
};

/** Act II but for the night hunt past the watchtowers. */
export const ACT_TWO: Readonly<Record<string, Scene<Stage>>> = { a2_tithe, a2_first_catch, a2_growing, a2_first_flight, a2_raid, a2_horn };

import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import { written, type CopyKey } from '../core/copy';
import { STORY_MOODS } from '../light/moods';
import { FOOT_KEYS, KEYS, STEER_KEYS } from '../play/controls';
import { ANOTHER_TRY, ARCHES, CHASM, CLEFT, CLIMB, DECK, FISHING, GROTTO, PORCH, RAID_MIDDLE, onward, RAY_WATERS, SKIM, UPSTREAM, WAY_HOME, LAMPS } from './places';
import { Escort } from './escort';
import { wrap } from '../physics/flightModel';
import { chain, curve } from '../play/rail';
import { converse } from './converse';
import { lines } from './talk';
import { LETS_GO } from './person';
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
/** The heading from one place to another. */
const facing = (from: THREE.Vector3, to: THREE.Vector3) => Math.atan2(to.x - from.x, to.z - from.z);
const g = (x: number, y: number, z: number) => GROTTO.at(x, y, z);

/** The village listens in a half circle: Halvard with his back to the sea, Kael in the gap between the others. */
const HALL = new THREE.Vector3(-1600.5, 283.4, 522.6), LISTENS = new THREE.Vector3(-1601.1, 283.4, 519.9);
const CROWD = [new THREE.Vector3(-1602.9, 283.4, 521.2), new THREE.Vector3(-1598.9, 283.4, 520.7)] as const;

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
    w.set(STORY_MOODS.village_evening, DECK.heading + 0.7, 'village_night');
    // The lantern on the crane, and hearths behind it
    w.glow = { at: new THREE.Vector3(-1602.7, 286.3, 529.2), colour: FLAME, strength: 4, size: 0.5 };
  },
  // Off the edge without wings: back to the deck
  failed: (w) => w.hero.position.y < DECK.spawn.y - 25,
  steps: [
    converse(lines('a2_tithe', 1, 9), () => ({ from: new THREE.Vector3(-1597, 285, 516) })),
    // What Kael thinks of it is for nobody else
    converse(lines('a2_tithe', 10), (w) => ({
      from: new THREE.Vector3(-1597, 285, 516), opening: 'face',
      // The eyes go after him
      acts: { '10': () => w.performance.look('kael', () => w.people.get('halvard')!.face) },
    }), {
      enter(w) {
        // Halvard has said what he came to say. The others stay, and go on worrying
        w.people.get('halvard')!.goal = { to: new THREE.Vector3(-1606.5, 283.4, 519.5) };
        const [a, b] = [w.people.get('villager_a')!, w.people.get('villager_b')!];
        a.gaze.at = undefined;
        b.goal = { to: new THREE.Vector3(-1601.6, 283.4, 522), facing: facing(CROWD[1], a.at) };
      },
    }),
    {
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
    w.blowUp(ANOTHER_TRY);
    w.shoal.begin(FISHING);
    w.hero.put(DECK.start, DECK.ahead);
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
      goal: (w) => (!w.hero.walker.grounded ? overWater : w.near(DECK.rail, 3) ? DECK.off : DECK.rail),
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
      // The wind comes up from under the cliff as soon as there is something to carry
      enter(w) { audio.stage = 'hatchling'; w.blowUp(WAY_HOME); },
      goal: () => door,
      hint: (w) => (w.near(door, 60) ? { text: 'hud.land_prompt', keys: KEYS.flare } : undefined),
      until: (w) => w.near(door, w.hero.mode === 'walk' ? 14 : 7),
    },
  ],
};

/** How grown Vael is after each meal. */
/** Where Kael and Vael meet for each meal, in the glade's own metres. */
const MEALS = [
  { kael: g(1.4, 0, 4.4), vael: g(-0.6, 0.03, 1.2) }, { kael: g(-2.4, 0, 3), vael: g(1.8, 0.03, 0.4) },
  { kael: g(2.8, 0, 2.4), vael: g(-0.4, 0.03, 0.6) }, { kael: g(-2.2, 0, 3.6), vael: g(0.8, 0.03, -0.4) },
] as const;
const AGES = [0.05, 0.16, 0.32, 0.55, 1] as const;

/** The light of each meal's day. */
const DAYS = [STORY_MOODS.glade_morning, STORY_MOODS.glade_noon, STORY_MOODS.glade_gold, STORY_MOODS.glade_dusk] as const;

/** The first meal is eaten out of Kael's hand. */
function fromHand(before: readonly CopyKey[]): Step<Stage>[] {
  const near = (w: Stage) => Math.hypot(w.chick.at.x - w.hero.position.x, w.chick.at.z - w.hero.position.z) < 3.4;
  let eaten = false;
  return [
    {
      say: before,
      update(w, _, t) {
        w.offerFish();
        w.chick.watch = w.fishAt;
        w.hero.gaze = w.chick.at.clone().setY(w.chick.at.y + 0.35);
        w.chick.wants.tilt = Math.sin(t * 1.4) > 0.3 ? 0.8 : -0.5;
        w.chick.wants.flutter = Math.sin(t * 0.9 + 1) > 0.6 ? 0.7 : 0;
      },
      goal: (w) => w.chick.at.clone().setY(w.chick.at.y + 0.7),
      hint: (w) => (near(w) ? FEED : undefined),
      until: (w, t) => t > 1 && near(w) && w.feet.use,
    },
    {
      enter(w) {
        const { hero, chick } = w;
        eaten = false;
        hero.face(facing(hero.position, chick.at));
        hero.still = 'offer';
        const { x, y, z } = hero.position, h = hero.heading, eye = new THREE.Vector3(x + Math.sin(h) * 1.25 + Math.cos(h) * 1.75, y + 0.62, z + Math.cos(h) * 1.25 - Math.sin(h) * 1.75);
        // Low beside them, on the hand and whoever comes to it
        w.director.show({ from: (t) => eye.clone().add(new THREE.Vector3(0, -t * 0.02, 0)), at: () => chick.at.clone().setY(chick.at.y + 0.4).lerp(w.palm(), 0.5), fov: (t) => 44 - Math.min(t, 5) * 1.6, hand: 0.6, lag: 3 });
      },
      update(w, dt, t) {
        const { hero, chick } = w, palm = w.palm(), ahead = new THREE.Vector3(Math.sin(hero.heading), 0, Math.cos(hero.heading));
        hero.gaze = chick.at.clone().setY(chick.at.y + 0.35);
        chick.watch = t < 4 ? palm : hero.figure.face(new THREE.Vector3());
        // Comes a step at a time, sniffs, and only then takes it
        if (t >= 0.9 && t - dt < 0.9) chick.goal = palm.clone().addScaledVector(ahead, chick.nose + 0.28).setY(chick.at.y);
        if (t >= 2.3 && t - dt < 2.3) chick.goal = palm.clone().addScaledVector(ahead, chick.nose * 0.86).setY(chick.at.y);
        chick.wants.tilt = t > 1.6 && t < 2.3 ? 0.9 : 0;
        chick.wants.gape = t > 3 && t < 3.35 ? 1 : t > 3.4 && t < 5 && Math.sin(t * 14) > 0 ? 0.55 : 0;
        chick.wants.peck = t > 3.1 && t < 3.5 ? 0.6 : 0;
        if (t > 3.35 && !eaten) { eaten = true; audio.vael('chirp', chick.at); }
        if (eaten) w.fishAt = t < 4.9 ? chick.mouth(new THREE.Vector3()) : undefined;
        else w.offerFish();
        chick.wants.flutter = t > 4.9 && t < 6 ? 0.8 : 0;
        if (t > 5.2 && !w.hud.speaking) w.dim = Math.min(1, w.dim + dt / 0.6);
      },
      until: (w) => w.dim >= 1,
    },
  ];
}

/** Vael comes to Kael, begs, and goes after what is thrown. Then days pass and Vael is bigger. */
function meal(n: 2 | 3 | 4, before: readonly CopyKey[], after: readonly CopyKey[]): Step<Stage>[] {
  let thrown = new THREE.Vector3(), from = new THREE.Vector3();
  const beg = (w: Stage, t: number) => {
    const { chick, hero } = w, palm = w.palm(), gap = Math.hypot(chick.at.x - hero.position.x, chick.at.z - hero.position.z), want = chick.nose + 0.9;
    w.offerFish();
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
        // Another day, and another corner of the glade
        w.hero.still = w.hero.gaze = undefined;
        w.director.drop();
        w.hero.put(MEALS[n - 1]!.kael, facing(MEALS[n - 1]!.kael, MEALS[n - 1]!.vael));
        w.chick.put(MEALS[n - 1]!.vael, facing(MEALS[n - 1]!.vael, MEALS[n - 1]!.kael), AGES[n - 1]);
        w.set(DAYS[n - 1]!, CLEFT, 'grotto');
        w.dim = 1;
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
        // Where Kael faces: into the open at noon, to the water's edge in the evening, and high up at dusk
        const a = hero.heading + (n === 2 ? -0.75 : n === 3 ? 0.35 : 0.6), long = (n === 3 ? 3.4 : 2.2) + chick.nose;
        thrown = hero.position.clone().add(new THREE.Vector3(Math.sin(a) * long, 0, Math.cos(a) * long));
        const middle = g(0, 0, 0.6), out = thrown.distanceTo(middle);
        if (out > 4) thrown.lerp(middle, 1 - 4 / out);
const side = hero.heading + 2.2, far = 1.7 + chick.size * 5, eye = chick.at.clone().lerp(thrown, 0.5).add(new THREE.Vector3(Math.sin(side) * far, 0.55 + chick.size * 0.9, Math.cos(side) * far));
        w.director.show({ from: eye, at: () => chick.at.clone().setY(chick.at.y + 0.3 + chick.size * 1.3), fov: 42, hand: 1, lag: 5 });
        thrown.y = GROTTO.origin.y + 0.05;
        hero.still = 'throw';
      },
      update(w, dt, t) {
        const { chick, hero } = w;
        if (t < LETS_GO.throw) { w.offerFish(); from = w.palm(); chick.watch = from; chick.wants.crouch = 0.8; return; }
        if (t < LETS_GO.throw + dt) audio.play('step_grass', from);
        if (t > 1) hero.still = undefined;
        t -= LETS_GO.throw;
        chick.wants.crouch = 0;
        const k = Math.min(t / 0.75, 1);
        const mouth = chick.mouth(new THREE.Vector3());
        w.fishAt = t < 0.75 ? from.clone().lerp(thrown, k).add(new THREE.Vector3(0, Math.sin(k * Math.PI) * (n === 4 ? 3.4 : 1.5), 0)) : t < 2 ? mouth : undefined;
        w.fish.rotation.set(t < 0.75 ? t * 8 : 0.2, hero.heading, 0);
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
          w.sneeze();
          audio.play('vael_hatchling_sneeze', chick.at);
        }
        if (n === 3 && t > 2.6 && t < 5 && !chick.walking) chick.goal = g(Math.sin(t * 2.4) * 2.6, 0.03, Math.cos(t * 2.4) * 2.6 + 0.5);
        // Days pass, except before the last and greatest change, which Kael sees
        if (n < 4 && t > 3 && !w.hud.speaking) w.dim = Math.min(1, w.dim + dt / 0.6);
      },
      until: (w, t) => (n < 4 ? w.dim >= 1 : t > 3 && !w.hud.speaking),
    },
  ];
}

const a2_growing: Scene<Stage> = {
  place: 'ui.roost.sanctuary_title', objective: 'story.objectives.a2_growing', next: 'a2_lanterns',
  begin(w) {
    w.clear('grotto');
    w.egg.visible = false;
    w.hero.put(MEALS[0]!.kael, facing(MEALS[0]!.kael, MEALS[0]!.vael));
    w.chick.put(MEALS[0]!.vael, facing(MEALS[0]!.vael, MEALS[0]!.kael), AGES[0]);
    w.set(DAYS[0], CLEFT, 'grotto');
    audio.stage = 'hatchling';
    audio.prepare('vael_hatchling_chirp', 'vael_hatchling_sneeze', 'vael_scout_roar', 'vael_scout_joy');
  },
  steps: [
    ...fromHand(lines('a2_growing', 1, 1)),
    ...meal(2, [], lines('a2_growing', 2, 2)),
    ...meal(3, lines('a2_growing', 3, 3), []),
    ...meal(4, lines('a2_growing', 4, 4), []),
    {
      // The last step to a scout, in full view
      enter(w) {
        w.hero.still = 'idle';
        w.hero.walker.put(g(1.6, 0, 4.6), TO_WATER + 0.2);
        w.chick.put(g(0, 0.03, -0.6), GROTTO.turn + Math.PI - 0.35, AGES[3]);
        // From the water, with the sun that falls through the cleft on Vael and on Kael's face behind
        w.director.show({ from: (t) => g(-2.9 + t * 0.06, 0.75 + t * 0.05, -6.1), at: (t) => g(0, 0.7 + 0.8 * THREE.MathUtils.smoothstep(t, 2, 4), -0.4), fov: (t) => 34 + 12 * THREE.MathUtils.smoothstep(t, 2.1, 3.8), hand: 0.8 });
      },
      update(w, dt, t) {
        const { chick } = w;
        chick.watch = t < 4.4 ? g(-2.9, 1, -6) : g(-3, 4, -8);
        w.hero.gaze = chick.at.clone().setY(chick.at.y + 1.2);
        chick.wants.crouch = t < 2.2 ? 0.7 : 0;
        chick.wants.shake = t > 1.4 && t < 2.6 ? 0.7 : 0;
        if (t > 2.2) chick.age = 1;
        chick.wants.flutter = t > 3.2 && t < 6.2 ? 1 : 0;
        chick.wants.gape = t > 4.6 && t < 5.8 ? 1 : 0;
        if (t > 2 && t < 4 && Math.random() < dt * 16) w.bristle(2, 1.6);
        if (t >= 4.6 && t - dt < 4.6) {
          audio.stage = 'scout';
          audio.vael('roar', chick.at);
          w.hud.tell('ui.roost.grown_title');
        }
      },
      until: (_, t) => t > 6.2,
    },
    {
      // Vael comes over, and for the first time a hand lies on that muzzle
      say: lines('a2_growing', 5),
      enter(w) {
        const { chick, hero } = w, way = chick.at.clone().sub(hero.position).setY(0).normalize();
        chick.age = 1;
        hero.walker.put(hero.position.clone(), Math.atan2(way.x, way.z));
        chick.goal = hero.position.clone().addScaledVector(way, chick.nose + 1.1).setY(chick.at.y);
        const side = new THREE.Vector3(way.z, 0, -way.x), middle = hero.position.clone().addScaledVector(way, 0.7);
        w.director.show({ from: middle.clone().addScaledVector(side, 3.4).addScaledVector(way, -0.9).setY(hero.position.y + 1.5), at: middle.setY(hero.position.y + 1.2), fov: 50 });
      },
      update(w, dt, t) {
        const { chick, hero } = w, muzzle = chick.mouth(new THREE.Vector3());
        hero.gaze = muzzle.clone();
        if (t < 0.5) return;
        // The head comes down to the height of a shoulder, and then the last short steps. ahead: from Kael to the muzzle, along Vael's own line
        const line = chick.at.clone().sub(hero.position).setY(0), far = line.length(), way = muzzle.clone().sub(hero.position).setY(0), ahead = way.dot(line.normalize());
        chick.wants.bow = THREE.MathUtils.clamp(chick.wants.bow + dt * 0.8 * (muzzle.y - hero.position.y - 1.32), 0, 1.6);
        chick.watch = hero.middle.clone();
        if (chick.walking) return;
        // Turn to Kael first: how far the neck reaches only counts straight ahead. And only ever closer, never away
        const off = wrap(Math.atan2(-line.x, -line.z) - chick.heading);
        chick.heading += off * (1 - Math.exp(-3.5 * dt));
        if (Math.abs(off) < 0.12 && ahead > 0.72 && t > 2.4) chick.goal = hero.position.clone().addScaledVector(line, far - ahead + 0.6).setY(chick.at.y);
        if (way.length() > 0.85 || muzzle.y > hero.position.y + 1.6) return;
        hero.still = 'touch';
        // The wrist stays short of it, and the palm lies on it
        w.performance.hand(muzzle.addScaledVector(way.normalize(), -0.09).add(new THREE.Vector3(0, 0.05, 0)));
      },
      until: (w, t) => t > 7 && !w.hud.speaking,
    },
  ],
  end: (w) => { w.hero.still = w.hero.camera.shot = w.hero.gaze = undefined; w.performance.hand(undefined); w.director.drop(); },
};

const a2_lanterns: Scene<Stage> = {
  place: 'hud.altitude_cloudsea', objective: 'story.objectives.a2_lanterns', next: 'a2_first_flight',
  begin(w) {
    w.clear('world');
    w.egg.visible = false;
    w.timber = true;
    w.blowUp(WAY_HOME, false);
    w.rays.begin(RAY_WATERS);
    w.hero.put(DECK.start, DECK.ahead);
    w.hero.mayGlide = true;
    w.hero.perch = PORCH.at(0, 1, 2);
    w.glow = undefined;
    w.set(STORY_MOODS.night_hunt, 2.2, 'calm_flight');
    audio.prepare('hook_throw', 'hook_catch', 'grotto');
  },
  failed(w) {
    if (w.watch?.caught) w.hud.tell('hud.spotted');
    return !!w.watch?.caught || w.soaked > 1 || (w.hero.mode === 'walk' && w.height < 1.1);
  },
  steps: [
    {
      say: lines('a2_lanterns', 1, 2),
      goal: (w) => (!w.hero.walker.grounded ? RAY_WATERS : w.near(DECK.rail, 3) ? DECK.off : DECK.rail),
      hint: () => LAUNCH,
      until: (w) => w.hero.mode === 'glide',
    },
    {
      goal: (w) => w.prey ?? RAY_WATERS,
      hint: (w) => (w.hero.mode === 'walk' ? LAUNCH : w.prey ? THROW : undefined),
      until: (w) => w.caught > 0,
    },
    {
      // Home, past the lanterns. Whoever is caught begins again out here, with the ray
      from(w) {
        w.clear('world');
        w.egg.visible = false;
        w.blowUp(WAY_HOME, false);
        w.rays.begin(RAY_WATERS);
        w.rays.take(0);
        w.caught = 1;
        w.hero.launch(RAY_WATERS.clone().add(new THREE.Vector3(10, 20, 10)), Math.atan2(PORCH.origin.x - RAY_WATERS.x, PORCH.origin.z - RAY_WATERS.z), w.time);
        w.hero.perch = PORCH.at(0, 1, 2);
        w.set(STORY_MOODS.night_hunt, 2.2, 'calm_flight');
      },
      say: lines('a2_lanterns', 3, 3),
      enter: (w) => w.keepWatch(LAMPS),
      goal: () => door,
      hint: (w) => (w.near(door, 60) ? { text: 'hud.land_prompt', keys: KEYS.flare } : undefined),
      until: (w) => w.near(door, w.hero.mode === 'walk' ? 14 : 7),
    },
    {
      say: lines('a2_lanterns', 4),
      enter(w) { w.watch = undefined; w.glow = undefined; },
      until: (w, t) => t > 2 && !w.hud.speaking,
    },
  ],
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
      // A blink while Kael climbs up, and off they go: a crouch, a leap over the pool, and out through the cleft
      update: (w, dt) => { w.dim = Math.min(1, w.dim + dt / 0.22); w.hero.still = 'idle'; },
      until: (w) => w.dim >= 1,
    },
    {
      from: () => undefined,
      say: lines('a2_first_flight', 2, 2),
      enter(w) {
        const from = g(-0.6, 1.5, -0.6), gap = g(-4.9, 3.6, -12), out = PORCH.at(3, 7, 24), way = gap.clone().sub(from).normalize(), sea = out.clone().sub(gap).normalize();
        aloft(w, from, facing(from, gap));
        w.dim = 1;
        const through = way.clone().lerp(sea, 0.5).normalize().multiplyScalar(13);
        w.ride!.follow(chain(
          curve(from, new THREE.Vector3(), from.clone().add(new THREE.Vector3(0, -0.35, 0)), new THREE.Vector3(), 1.1, { effort: () => 0.05 }),
          curve(from.clone().add(new THREE.Vector3(0, -0.35, 0)), way.clone().multiplyScalar(2).setY(6), gap, through, 2.1, { effort: () => 1 }),
          curve(gap, through, out, sea.clone().multiplyScalar(24), 2.4, { effort: (t) => (t < 1.4 ? 1 : 0.4) }),
        ));
        w.director.show({ from: g(3.4, 0.8, 1.8), at: () => w.parts.vael.object.position.clone().add(new THREE.Vector3(0, 1.2, 0)), fov: 46, hand: 1, lag: 7 });
      },
      update(w, dt, t) {
        w.dim = Math.max(0, w.dim - dt / 0.3);
        // Outside, they burst out of the rock towards us
        if (t >= 2.6 && t - dt < 2.6) w.director.show({ from: PORCH.at(9, 3.4, 21), at: () => w.hero.position.clone(), fov: 42, hand: 1.6, lag: 6 });
        if (t >= 5.2 && t - dt < 5.2) { w.director.release(1.3); w.showGate(ARCHES[0]); audio.vael('joy', w.hero.position); }
      },
      goal: () => ARCHES[0].at,
      hint: (_) => ({ text: 'tutorial.flap', keys: KEYS.beat }),
      until: through(0),
    },
    {
      from: (w) => aloft(w, ARCHES[0].at.clone(), facing(ARCHES[0].at, CLIMB[1])),
      say: lines('a2_first_flight', 3, 3),
      enter(w) { audio.vael('joy', w.hero.position); w.showGate(ARCHES[1]); w.escort = new Escort(CLIMB[1], CLIMB[2]); },
      goal: (w) => onward(CLIMB, w.hero.position),
      hint: (w) => (w.flying!.position.y < 700 ? { text: 'tutorial.climb', keys: [KEYS.up[0]] } : { text: 'tutorial.bank', keys: [KEYS.left[0], KEYS.right[0]] }),
      until: through(1),
    },
    {
      from: (w) => aloft(w, ARCHES[1].at.clone(), facing(ARCHES[1].at, ARCHES[2].at)),
      enter(w) { audio.vael('chirp', w.hero.position); w.showGate(ARCHES[2]); },
      // Whoever came up through the great arch with Vael flies on a little, and then turns off over the isles
      update(w, dt, t) { if (t >= 3 && t - dt < 3) w.escort?.leave(); },
      goal: () => ARCHES[2].at,
      until: through(2),
    },
    {
      say: lines('a2_first_flight', 4, 4),
      enter(w) { w.showGate(); w.skimmed = 0; w.escort?.leave(); },
      goal: () => SKIM,
      hint: () => ({ text: 'tutorial.dive', keys: [KEYS.tuck[0]] }),
      until: (w) => w.skimmed > 2.5,
    },
    {
      say: lines('a2_first_flight', 5),
      enter(w) { audio.vael('worry', w.hero.position); w.smoke(true); },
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
    w.smoke(true);
    w.set(STORY_MOODS.raid, 1.1, 'fight');
    audio.stage = 'scout';
    audio.prepare('fight', 'torch_whoosh', 'vael_grown_roar', 'vael_grown_anger', 'vael_grown_worry');
    w.gather({ who: 'halvard', at: DECK.folk[1]!, facing: RAID_MIDDLE, clip: 'wave' }, { who: 'villager_a', at: DECK.folk[0]!, facing: DECK.wheel, clip: 'cower' });
    w.callDrakes();
  },
  update: (w) => void w.startRaid(),
  // The village is what is at stake: Vael always finds the wind again, but Skarhold burns only once
  failed(w) {
    if (w.village > 0) return false;
    if (written('hud.village_lost')) w.hud.tell('hud.village_lost');
    return true;
  },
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
      until: (w, t) => t > 3 && !w.hud.speaking,
    },
  ],
};

/** Everyone on the fishers' deck, seen from the rock wall with the evening sky behind them. */
const ELDER = new THREE.Vector3(-1603.2, 283.4, 520), HERO_STANDS = new THREE.Vector3(-1600.7, 283.4, 520.4), VAEL_LANDS = new THREE.Vector3(-1597, 283.45, 522.9);
/** Where the raid has left the deck glowing. */
const SCARS = [[-1606.8, 283.6, 517.2], [-1595.2, 283.6, 526.2], [-1608.4, 284.4, 525.4]].map(([x, y, z]) => new THREE.Vector3(x, y, z));

const onDeck = (w: Stage) => {
  w.clear('world');
  w.egg.visible = false;
  w.timber = true;
  w.crowded();
  w.hero.put(HERO_STANDS, facing(HERO_STANDS, ELDER));
  w.hero.still = 'idle';
  w.chick.put(VAEL_LANDS, facing(VAEL_LANDS, ELDER), 1);
  w.gather({ who: 'halvard', at: ELDER, facing: HERO_STANDS, clip: 'talk' }, { who: 'villager_b', at: new THREE.Vector3(-1598.7, 283.4, 519), facing: HERO_STANDS, clip: 'listen' });
  w.set(STORY_MOODS.after_raid, DECK.heading + 1.9, 'village_night');
  w.embers = SCARS;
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
    w.set(STORY_MOODS.after_raid, DECK.heading + 1.9, 'calm_flight');
    audio.stage = 'scout';
  },
  steps: [
    {
      goal: () => DECK.rail,
      hint: (w) => (w.near(DECK.rail, 130) ? { text: 'tutorial.land', keys: KEYS.flare } : undefined),
      until: (w) => w.near(DECK.rail, w.flying!.flare > 0.4 ? 42 : 20),
    },
    {
      // Vael brings them in: over the rail, wings against the air, and down on the boards
      enter(w) {
        const s = w.flying!, end = VAEL_LANDS.clone().add(new THREE.Vector3(0, 1.45, 0)), going = { x: s.air.x + s.wind.x, y: s.air.y + s.wind.y, z: s.air.z + s.wind.z };
        const far = Math.hypot(end.x - s.position.x, end.y - s.position.y, end.z - s.position.z), seconds = THREE.MathUtils.clamp(far / 9, 3, 5.5);
        w.ride!.follow(curve(s.position, going, end, { x: 0, y: -1.3, z: 0 }, seconds, { facing: facing(VAEL_LANDS, ELDER), flare: (t) => (t > seconds * 0.5 ? 1 : 0), effort: (t) => (t > seconds * 0.55 ? 0.95 : 0.15) }));
        w.director.show({ from: new THREE.Vector3(-1602.9, 285, 519.4), at: () => w.hero.position.clone(), fov: (t) => 50 - 10 * THREE.MathUtils.smoothstep(t, 0, seconds), hand: 1, lag: 9 });
      },
      until: (w) => w.ride?.guided === undefined,
    },
    converse(lines('a2_horn', 1), (w) => ({
      from: new THREE.Vector3(-1603.3, 285, 516.2), hold: true, lamp: 1.2,
      // Past Halvard to the two whom he has to judge
      wide: { from: (t) => new THREE.Vector3(-1605.4 + t * 0.03, 285.45, 518.5), at: new THREE.Vector3(-1598.6, 284.7, 521.9), fov: 46, hand: 0.5 },
      // Low and wary, until the old man says what the two of them are
      acts: { '04': () => { w.chick.wants.crouch = 0; } },
    }), {
      from: () => undefined,
      enter(w) { onDeck(w); w.chick.wants.crouch = 0.45; },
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
        if (once(4.3)) {
          // Low between the two men, up at all of Vael
          w.performance.picture('vael', 'kael', 'vael');
          w.director.show({ from: (s) => new THREE.Vector3(-1602.3 - s * 0.05, 284.55, 521.7), at: () => w.chick.face(new THREE.Vector3()).add(new THREE.Vector3(0, -0.25, 0)), fov: 50, lag: 5, hand: 0.8 });
        }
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

/** All of Act II. */
export const ACT_TWO: Readonly<Record<string, Scene<Stage>>> = { a2_tithe, a2_first_catch, a2_growing, a2_lanterns, a2_first_flight, a2_raid, a2_horn };

import * as THREE from 'three/webgpu';
import { FOOT_KEYS, KEYS, STEER_KEYS } from '../play/controls';
import { CLEFT, DECK, GROTTO, LEDGE, NEST_AT, TOO_LOW } from './places';
import { audio } from '../audio';
import { STORY_MOODS } from '../light/moods';
import { LETS_GO } from './person';
import type { Hint, Scene } from './runner';
import { GAP, HORN, LANDING } from './sets';
import type { Stage } from './stage';

const USE: Hint = { text: 'hud.pickup_prompt', keys: FOOT_KEYS.use };
const LAUNCH: Hint = { text: 'tutorial.glider_launch', keys: FOOT_KEYS.jump };
const STEER: Hint = { text: 'tutorial.glider_steer', keys: STEER_KEYS };
const LAND: Hint = { text: 'hud.land_prompt', keys: KEYS.flare };
const HOOK: Hint = { text: 'tutorial.grapple', keys: FOOT_KEYS.tool };
const TORCH: Hint = { text: 'tutorial.torch', keys: FOOT_KEYS.tool };
const FEED: Hint = { text: 'tutorial.feed', keys: FOOT_KEYS.use };

const landing = LEDGE.at(LANDING.x, 1.5, LANDING.z);
const nest = LEDGE.at(NEST_AT.x, 0, NEST_AT.z);
const overNest = LEDGE.at(NEST_AT.x, 1.3, NEST_AT.z);
const entrance = LEDGE.at(-31, 0, 3.5);
const edge = LEDGE.at(GAP.from - 2.2, 0, 6.2);
const across = LEDGE.at(GAP.to + 4.2, 0, 6.6);
const hold = { at: LEDGE.at(HORN.x, HORN.y, HORN.z), to: across, reach: 18 };
const pack = LEDGE.at(NEST_AT.x + 4.4, 0, NEST_AT.z + 3.4);
const torchAt = LEDGE.at(NEST_AT.x + 4.1, 0.22, NEST_AT.z + 3.0);

/** The way along the ledge, as a heading. */
const ALONG = LEDGE.turn + Math.PI / 2;
const fell = (w: Stage) => w.hero.position.y < LEDGE.origin.y - 11;
const local = (w: Stage) => LEDGE.local(w.hero.position);
/** Out in the opening, where dusk comes from. */
const OUT = LEDGE.turn;

function onLedge(w: Stage, at: THREE.Vector3, heading: number): void {
  w.clear('world');
  w.putEgg(nest);
  w.hero.put(at, heading);
  w.hero.camera.wary = true;
}

const a1_hum: Scene<Stage> = {
  place: 'hud.altitude_skarhold', objective: 'story.objectives.a1_hum', next: 'a1_nest',
  begin(w) {
    w.clear('world');
    w.putEgg(nest);
    w.dressDeck();
    w.gather({ who: 'villager_a', at: DECK.folk[0]!, facing: DECK.wheel, clip: 'haul' });
    w.hero.put(DECK.spawn, DECK.heading);
    w.hero.mayGlide = true;
    w.hero.perch = landing;
    w.set(STORY_MOODS.hum, 2.2, 'calm_flight');
    audio.prepare('grotto');
  },
  // Too low, or so far under the ledge that nothing leads up to it any more
  failed: (w) => w.hero.position.y < TOO_LOW || (w.near(landing.clone().setY(w.hero.position.y), 80) && w.hero.position.y < landing.y - 42),
  steps: [
    {
      say: ['dialogue.a1_hum.01_villager', 'dialogue.a1_hum.02_kael'],
      goal: () => DECK.rail,
      until: (w, t) => t > 9 || w.near(DECK.rail, 5) || w.hero.mode === 'glide',
    },
    {
      say: ['dialogue.a1_hum.03_kael', 'dialogue.a1_hum.04_kael'],
      goal: (w) => (w.near(DECK.rail, 3) || !w.hero.walker.grounded ? landing : DECK.rail),
      hint: () => LAUNCH,
      until: (w) => w.hero.mode === 'glide',
    },
    {
      say: ['dialogue.a1_hum.05_kael'],
      goal: () => landing,
      hint: (w) => (w.hero.mode === 'walk' ? LAUNCH : w.near(landing, 90) ? LAND : STEER),
      until: (w) => w.hero.mode === 'walk' && w.hero.walker.grounded && w.near(landing, 25),
    },
  ],
};

const a1_nest: Scene<Stage> = {
  place: 'hud.altitude_arches', objective: 'story.objectives.a1_nest', next: 'a1_defend',
  begin(w) {
    onLedge(w, entrance, ALONG);
    w.set(STORY_MOODS.nest, OUT + 0.9, 'grotto');
    audio.prepare('fight', 'lynx_growl', 'lynx_snarl', 'lynx_yelp');
    w.hero.hold = hold;
  },
  failed: fell,
  steps: [
    {
      say: ['dialogue.a1_nest.01_kael'],
      goal: (w) => (w.hero.mode === 'hook' ? undefined : w.hero.canHook ? hold.at : edge),
      hint: (w) => (w.hero.canHook ? HOOK : undefined),
      until: (w) => w.hero.mode === 'walk' && w.hero.walker.grounded && local(w).x > GAP.to,
    },
    {
      from: (w) => onLedge(w, across, ALONG),
      enter: (w) => { w.hero.hold = undefined; },
      goal: () => overNest,
      hint: (w) => (w.near(nest, 2.4) ? USE : undefined),
      until: (w) => w.used(nest, 2.4),
    },
    {
      say: ['dialogue.a1_nest.02_kael', 'dialogue.a1_nest.03_kael', 'dialogue.a1_nest.04_kael'],
      enter(w) {
        w.hero.still = 'kneel';
        w.hero.glider.object.visible = false; // off with the wings: this may take a while
        w.hero.face(Math.atan2(nest.x - w.hero.position.x, nest.z - w.hero.position.z));
      },
      update(w, _, t) {
        const { x, z } = w.hero.position, back = Math.atan2(x - nest.x, z - nest.z), warm = overNest.clone().setY(nest.y + 0.35);
        // The last line is about what is behind: the head comes round before the words do
        w.hero.gaze = w.hud.left < 2 && t > 1 ? LEDGE.at(38, 2, -5) : warm;
        const face = w.hero.figure.face(new THREE.Vector3());
        if (w.hud.left > 2 || t < 1) w.film('egg', warm, { turn: back + 1.15, up: 0.45, far: 2.3, fov: 38, push: 0.07, aside: 0.35 });
        else if (w.hud.left > 1) w.film('face', face, { turn: back + Math.PI + 0.55, up: -0.16, far: 1.35, fov: 28, aside: 0.1 });
        else w.film('behind', face, { turn: back + Math.PI - 0.5, up: 0.02, far: 1.5, fov: 32, aside: -0.3 });
      },
      until: (w, t) => t > 2 && !w.hud.speaking,
    },
  ],
  end: (w) => { w.hero.still = w.hero.camera.shot = w.hero.gaze = undefined; },
};

const beside = LEDGE.at(NEST_AT.x + 1, 0, NEST_AT.z + 2.6);
const a1_defend: Scene<Stage> = {
  place: 'hud.altitude_arches', objective: 'story.objectives.a1_defend', next: 'a1_hatch',
  begin(w) {
    onLedge(w, beside, ALONG);
    w.set(STORY_MOODS.ambush, OUT + 0.6, 'fight');
    w.bundle.visible = true;
    w.bundle.position.copy(pack);
    w.putTorch(torchAt);
  },
  failed: (w) => fell(w) || !!w.fight?.lost,
  steps: [
    {
      say: ['dialogue.a1_defend.01_kael'],
      enter: () => audio.play('lynx_growl', LEDGE.at(30, 5, -6)),
      goal: () => torchAt,
      hint: (w) => (w.near(pack, 2.6) ? USE : undefined),
      until: (w) => w.used(pack, 2.6),
    },
    {
      say: ['dialogue.a1_defend.02_kael'],
      from(w) {
        onLedge(w, LEDGE.at(NEST_AT.x + 1.2, 0, NEST_AT.z - 1.9), LEDGE.turn + Math.PI);
        w.bundle.visible = true;
      },
      enter(w) {
        w.putTorch();
        w.startFight();
      },
      hint: () => TORCH,
      until: (w) => w.fight!.repelled > 0,
    },
    {
      say: ['dialogue.a1_defend.03_kael'],
      hint: () => TORCH,
      until: (w) => w.fight!.repelled >= w.fight!.pack.length,
    },
    {
      say: ['dialogue.a1_defend.04_kael', 'dialogue.a1_defend.05_kael'],
      goal: () => overNest,
      hint: (w) => (w.near(nest, 2.4) ? USE : undefined),
      until: (w, t) => t > 1.5 && w.used(nest, 2.4),
    },
  ],
};

const g = (x: number, y: number, z: number) => GROTTO.at(x, y, z);
const cradle = g(0, 0.06, 0);
const seat = g(0.15, 0, 2.75);
/** From the nest towards the pool. */
const TO_WATER = GROTTO.turn + Math.PI;
const face = g(0.1, 1.05, 2.65);
const hatched = g(0, 0.03, 1.42);

const a1_hatch: Scene<Stage> = {
  place: 'ui.roost.sanctuary_title', objective: 'story.objectives.a1_hatch', next: 'a2_tithe',
  begin(w) {
    w.clear('grotto');
    w.putEgg(cradle);
    w.hero.put(g(0.8, 0, 6), TO_WATER + 0.1);
    w.set(STORY_MOODS.hatching, CLEFT, 'grotto');
    audio.stage = 'hatchling';
    audio.prepare('egg_hatch', 'vael_hatchling_chirp', 'vael_hatchling_sneeze', 'vael_hatchling_question', 'vael_hatchling_purr');
  },
  steps: [
    {
      say: ['dialogue.a1_hatch.01_kael'],
      goal: () => g(0, 1.3, 0),
      until: (w, t) => t > 2.5 && w.near(cradle, 3) && !w.hud.speaking,
    },
    {
      say: ['dialogue.a1_hatch.02_kael'],
      enter(w) {
        w.hero.still = 'idle';
        w.hero.camera.shot = { from: g(1.9, 1.2, 2.5), at: g(0, 0.5, 0.2) };
        audio.play('egg_crack', cradle);
      },
      update(w, dt, t) {
        w.hero.face(TO_WATER, dt * 3);
        w.egg.heat.value = Math.min(t / 3.2, 1) ** 2 * 1.4;
        w.egg.shake(0.25 + t * 0.22);
        if (Math.random() < dt * (3 + t * 4)) w.static(5);
      },
      until: (_, t) => t > 3.4,
    },
    {
      enter(w) {
        w.egg.split();
        w.egg.heat.value = 0;
        w.hushEgg();
        w.static(70);
        audio.play('egg_hatch', cradle);
        // The storm breaks, and one shaft of sun finds the nest
        w.shift(STORY_MOODS.hatched, 5);
        w.shaft(cradle);
        w.chick.put(g(0, 0.2, 0.05), GROTTO.turn);
        w.chick.wants.crouch = 1;
        w.chick.watch = face;
      },
      update(w, _, t) {
        if (t > 1.3 && !w.hero.still?.startsWith('kneel')) {
          // Down to its height, slowly
          w.hero.still = 'kneel';
          w.hero.walker.put(seat, TO_WATER);
          w.hero.camera.shot = { from: g(1.95, 0.8, 1.95), at: g(0, 0.52, 2.05) };
        }
        if (t > 1.6 && t < 1.7) w.chick.goal = hatched;
        w.chick.wants.crouch = t > 1.6 ? 0 : 1;
        w.chick.wants.shake = t > 3.6 && t < 4.5 ? 1 : 0;
        w.chick.wants.flutter = t > 1.5 && t < 4.6 ? 0.8 : 0;
        w.chick.at.y = THREE.MathUtils.lerp(cradle.y + 0.14, GROTTO.origin.y + 0.05, THREE.MathUtils.smoothstep(t, 1.7, 2.8));
      },
      until: (_, t) => t > 4.9,
    },
    {
      say: ['dialogue.a1_hatch.03_kael', 'dialogue.a1_hatch.04_kael'],
      enter: (w) => audio.vael('question', w.chick.at),
      update(w, dt, t) {
        w.chick.wants.tilt = t > 0.7 && t < 3 ? 1 : 0;
        // Breathes in, and out it comes
        const sneeze = t - 3.7;
        w.chick.wants.gape = sneeze > -0.5 && sneeze < 0.25 ? 0.8 : 0;
        w.chick.wants.peck = sneeze > 0 && sneeze < 0.25 ? 1 : 0;
        w.chick.wants.shake = sneeze > 0.35 && sneeze < 0.8 ? 0.6 : 0;
        if (sneeze >= 0 && sneeze < dt) {
          w.spark(w.chick.mouth(new THREE.Vector3()), 60, 1.3);
          audio.play('vael_hatchling_sneeze', w.chick.at);
        }
      },
      until: (w, t) => t > 5 && !w.hud.speaking,
    },
    {
      say: ['dialogue.a1_hatch.05_kael'],
      enter(w) {
        w.hero.still = 'offer';
        w.offerFish();
        w.chick.watch = w.fishAt;
      },
      hint: () => FEED,
      update(w, _, t) { w.offerFish(); w.chick.wants.tilt = Math.sin(t * 1.3) > 0.2 ? -0.7 : 0.2; w.chick.wants.crouch = 0.3; },
      until: (w, t) => t > 0.8 && w.feet.use,
    },
    {
      update(w, _, t) {
        // A toss from the open hand, up in an arc and into its mouth
        if (t < LETS_GO.toss) { w.hero.still = 'toss'; w.offerFish(); w.chick.wants.gape = t / LETS_GO.toss; return; }
        t -= LETS_GO.toss;
        const k = Math.min(t / 0.5, 1);
        const mouth = w.chick.mouth(new THREE.Vector3());
        w.fishAt = k < 1 ? w.palm().lerp(mouth, k).add(new THREE.Vector3(0, Math.sin(k * Math.PI) * 0.3, 0)) : t < 2.1 ? mouth : undefined;
        w.fish.rotation.set(k < 1 ? t * 9 : 0.2, Math.PI, 0);
        if (t > 1) w.hero.still = 'kneel';
        w.chick.wants.crouch = w.chick.wants.tilt = 0;
        w.chick.wants.gape = t < 0.53 ? 1 : t < 2.6 && Math.sin(t * 15) > 0 ? 0.6 : 0;
        w.chick.wants.peck = t > 0.3 && t < 0.65 ? 0.7 : 0;
        w.chick.wants.flutter = t > 0.55 && t < 1.65 ? 0.7 : 0;
      },
      until: (w, t) => {
        if (t > 2.9) w.fishAt = undefined;
        return t > 3;
      },
    },
    {
      say: ['dialogue.a1_hatch.06_kael'],
      enter(w) {
        audio.vael('joy', w.chick.at);
        w.chick.watch = undefined;
        w.chick.goal = g(0.72, 0.03, 2.15);
        w.hero.camera.shot = { from: g(1.95, 0.85, 1.35), at: g(0.5, 0.3, 2.3) };
      },
      update(w, _, t) {
        if (w.chick.walking) return;
        w.chick.wants.curl = 1;
        w.purrs(true);
        if (t < 3.5) w.chick.watch = undefined;
      },
      until: (w, t) => t > 7 && !w.hud.speaking,
    },
  ],
  end: (w) => { w.hero.still = w.hero.camera.shot = undefined; },
};

/** Act I. Later acts add their scenes to the story in session.ts in the same way. */
export const ACT_ONE: Readonly<Record<string, Scene<Stage>>> = { a1_hum, a1_nest, a1_defend, a1_hatch };

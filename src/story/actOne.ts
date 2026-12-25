import * as THREE from 'three/webgpu';
import { FOOT_KEYS, KEYS, STEER_KEYS } from '../play/controls';
import { CLEFT, DECK, GROTTO, LEDGE, NEST_AT, TOO_LOW } from './places';
import { audio } from '../audio';
import { wrap } from '../physics/flightModel';
import { STORY_MOODS } from '../light/moods';
import { converse } from './converse';
import { lines } from './talk';
import type { Hint, Scene } from './runner';
import { GAP, HORN, LANDING } from './sets';
import type { Stage } from './stage';

const USE: Hint = { text: 'hud.pickup_prompt', keys: FOOT_KEYS.use };
const LAUNCH: Hint = { text: 'tutorial.glider_launch', keys: FOOT_KEYS.jump };
const STEER: Hint = { text: 'tutorial.glider_steer', keys: STEER_KEYS, first: true };
const LAND: Hint = { text: 'hud.land_prompt', keys: KEYS.flare, first: true };
const HOOK: Hint = { text: 'tutorial.grapple', keys: FOOT_KEYS.tool };
const TORCH: Hint = { text: 'tutorial.torch', keys: FOOT_KEYS.tool, first: true };
const FEED: Hint = { text: 'hud.feed_prompt', keys: FOOT_KEYS.use };

const landing = LEDGE.at(LANDING.x, 1.5, LANDING.z);
const nest = LEDGE.at(NEST_AT.x, 0, NEST_AT.z);
const overNest = LEDGE.at(NEST_AT.x, 1.3, NEST_AT.z);
const entrance = LEDGE.at(-31, 0, 5.2);
const edge = LEDGE.at(GAP.from - 2.2, 0, 6.2);
const across = LEDGE.at(GAP.to + 4.2, 0, 6.6);
const hold = { at: LEDGE.at(HORN.x, HORN.y, HORN.z), to: across, reach: 18 };
const pack = LEDGE.at(NEST_AT.x + 3.5, 0, NEST_AT.z + 2.5);
const torchAt = LEDGE.at(NEST_AT.x + 3.2, 0.22, NEST_AT.z + 2.1);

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
    w.hero.put(DECK.start, DECK.ahead);
    w.hero.mayGlide = true;
    w.hero.perch = landing;
    w.set(STORY_MOODS.hum, 2.2, 'calm_flight');
    audio.prepare('grotto');
  },
  // Too low, or so far under the ledge that nothing leads up to it any more
  failed: (w) => w.hero.position.y < TOO_LOW || (w.near(landing.clone().setY(w.hero.position.y), 80) && w.hero.position.y < landing.y - 42),
  steps: [
    {
      say: lines('a1_hum', 1, 2),
      goal: () => DECK.rail,
      until: (w, t) => t > 9 || w.near(DECK.rail, 5) || w.hero.mode === 'glide',
    },
    {
      say: lines('a1_hum', 3, 4),
      goal: (w) => (!w.hero.walker.grounded ? landing : w.near(DECK.rail, 3) ? DECK.off : DECK.rail),
      hint: () => LAUNCH,
      until: (w) => w.hero.mode === 'glide',
    },
    {
      say: lines('a1_hum', 5),
      goal: () => landing,
      hint: (w) => (w.hero.mode === 'walk' ? LAUNCH : w.near(landing, 130) ? LAND : STEER),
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
      say: lines('a1_nest', 1, 1),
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
    converse(lines('a1_nest', 2), () => {
      const warm = overNest.clone().setY(nest.y + 0.35);
      return {
        lamp: 0.9,
        // First what Kael has found, with their hands and face behind it
        shots: { '02': () => ({ from: (t) => LEDGE.at(NEST_AT.x - 1.5 + t * 0.03, 0.85, NEST_AT.z - 1.35 + t * 0.03), at: warm.clone().setY(warm.y + 0.2), fov: 40, hand: 0.6 }) },
      };
    }, {
      enter(w) {
        // The storm draws in while nobody looks up from the egg
        w.shift(STORY_MOODS.gathering, 15);
        w.hero.still = 'kneel';
        w.hero.face(Math.atan2(nest.x - w.hero.position.x, nest.z - w.hero.position.z));
      },
      update(w) {
        // The last thing they notice is behind them: the head comes round before the words do
        if (w.hud.left < 2 && w.hud.speaking) w.performance.look('kael', LEDGE.at(38, 2, -5));
      },
    }),
  ],
  end: (w) => { w.performance.release(0); w.hero.still = undefined; },
};

/** Between the egg and the rim. */
const guard = LEDGE.at(NEST_AT.x + 0.9, 0, NEST_AT.z + 2.4);
const a1_defend: Scene<Stage> = {
  place: 'hud.altitude_arches', objective: 'story.objectives.a1_defend', next: 'a1_hatch',
  begin(w) {
    onLedge(w, guard, OUT);
    // The same light as when they last looked up, and then on into dusk
    w.set(STORY_MOODS.gathering, OUT + 0.9, 'fight');
    w.shift(STORY_MOODS.ambush, 14);
    w.bundle.visible = true;
    w.bundle.position.copy(pack);
    w.putTorch(torchAt);
  },
  failed: (w) => fell(w) || !!w.fight?.lost,
  steps: [
    {
      // From behind the egg: one after another they drop on to the rim, black against the sky
      say: lines('a1_defend', 1, 1),
      enter(w) {
        w.startFight();
        audio.play('lynx_growl', LEDGE.at(30, 5, 9));
        w.hero.still = 'idle';
        w.director.show({ from: (t) => LEDGE.at(NEST_AT.x - 1.7 + t * 0.1, 1.05, NEST_AT.z - 2.6 + t * 0.06), at: LEDGE.at(NEST_AT.x + 0.2, 1.5, NEST_AT.z + 6), fov: 52, hand: 1.2 });
      },
      update(w, dt, t) {
        // The one that will come first, eye to eye
        if (passes(3, t, dt)) w.director.show({ from: LEDGE.at(NEST_AT.x + 2.1, 0.7, NEST_AT.z + 1.4), at: LEDGE.at(26.3, 1.05, 10.8), fov: (s) => 40 - s * 2.5, hand: 1.4 });
      },
      until: (_, t) => t > 5.2,
    },
    {
      from(w) {
        onLedge(w, guard, OUT);
        w.bundle.visible = true;
        w.putTorch(torchAt);
        w.startFight();
      },
      enter(w) {
        w.hero.still = undefined;
        w.director.release(0.9);
      },
      goal: () => torchAt,
      hint: (w) => (w.near(pack, 2.6) ? USE : undefined),
      until: (w) => w.used(pack, 2.6),
    },
    {
      say: lines('a1_defend', 2, 2),
      from(w) {
        onLedge(w, guard, OUT);
        w.bundle.visible = true;
        w.startFight();
      },
      enter(w) {
        w.putTorch();
        w.beginFight();
      },
      hint: () => TORCH,
      until: (w) => w.fight!.repelled > 0,
    },
    {
      say: lines('a1_defend', 3, 3),
      hint: () => TORCH,
      until: (w) => w.fight!.repelled >= w.fight!.pack.length,
    },
    {
      say: lines('a1_defend', 4),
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
const hatched = g(0, 0.03, 1.42);
/** The camera's side of the two, all the way through. */
const ASIDE = g(4, 1, 1.6);
/** Kael's hand: held out at first, and then lower and closer, for somebody who has to dare. */
const OFFERED = g(0.16, 0.56, 2.06), LOWERED = g(0.1, 0.36, 1.98);
const STATIC = new THREE.Color(0.16, 0.5, 1);
/** True in the one step that passes a moment. */
const passes = (moment: number, t: number, dt: number) => t >= moment && t - dt < moment;
const film = () => ({ from: ASIDE, lamp: 0.35, hold: true });
/** What the shaft of sun on the nest throws at whoever is near it: gold, and from the side, so that a hand, a fish and a small back stand out from the dark. */
const GOLD = new THREE.Color(1, 0.7, 0.36);
const GLOW = () => ({ at: g(-1.9, 2.5, 0.1), colour: GOLD, strength: 11, size: 0.8 });
/** The same gold thrown back by the grass before Kael, who has turned away from the shaft to look down at Vael. */
const BOUNCE = () => ({ at: g(1.9, 1.2, 1.5), colour: GOLD, strength: 3.6, size: 0.8 });
const kneeling = (w: Stage) => {
  w.hero.still = 'kneel';
  w.hero.walker.put(seat, TO_WATER);
};
/** The fish lies across the open palm. */
const lay = (w: Stage) => {
  w.fishAt = w.palm().add(new THREE.Vector3(0, 0.035, 0));
  w.fish.rotation.set(0, TO_WATER + 1.2, 0);
};

/** The hand is out, and has been filmed. */
let offering = false;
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
      say: lines('a1_hatch', 1, 1),
      goal: () => g(0, 1.3, 0),
      until: (w, t) => t > 2.5 && w.near(cradle, 3) && !w.hud.speaking,
    },
    {
      // Something moves in there. Nobody says anything
      enter(w) {
        w.performance.film(film());
        w.performance.look('kael', cradle.clone().setY(cradle.y + 0.45));
        w.performance.mood('kael', 'awed');
        w.director.show({ from: (t) => g(1.15 - t * 0.05, 0.62, 1.5 - t * 0.09), at: g(0, 0.42, 0), fov: 34, hand: 0.6 });
        audio.play('egg_crack', cradle);
      },
      update(w, dt, t) {
        w.hero.face(TO_WATER, dt * 3);
        w.egg.heat.value = 0.25 * Math.min(t / 1.5, 1);
        w.egg.shake(0.2 + (passes(1.1, t, dt) ? 0.6 : 0));
        if (passes(1.1, t, dt)) { audio.play('egg_crack', cradle); w.static(14); }
      },
      until: (_, t) => t > 1.9,
    },
    converse(lines('a1_hatch', 2, 2), (w) => ({
      // Its veins light Kael's face from below, brighter with every beat
      ...film(), light: () => ({ at: cradle.clone().setY(cradle.y + 0.55), colour: STATIC, strength: 1.2 + w.egg.heat.value * 5, size: 0.4 }),
    }), {
      update(w, dt, t) {
        w.hero.face(TO_WATER, dt * 3);
        w.performance.look('kael', cradle.clone().setY(cradle.y + 0.45));
        w.egg.heat.value = 0.25 + Math.min(t / 3.2, 1) ** 2 * 1.15;
        w.egg.shake(0.25 + t * 0.2);
        if (Math.random() < dt * (3 + t * 4)) w.static(5);
      },
      until: (_, t) => t > 2.4,
    }),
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
        w.director.show({ from: (t) => g(1.3, 0.75 - t * 0.12, 1.75 + t * 0.05), at: g(0, 0.4, 0.15), fov: 38, hand: 1 });
        w.performance.look('kael', () => w.chick.face(new THREE.Vector3()));
      },
      update(w, dt, t) {
        // Down to its height, slowly
        if (passes(1.3, t, dt)) kneeling(w);
        if (passes(1.6, t, dt)) {
          w.chick.goal = hatched;
          // On the ground with it, and it comes out towards us
          w.director.show({ from: (s) => g(0.95 - s * 0.05, 0.3, 2.35), at: () => w.chick.face(new THREE.Vector3()), fov: 36, lag: 5, hand: 0.8 });
        }
        w.chick.wants.crouch = t > 1.6 ? 0 : 1;
        w.chick.wants.shake = t > 3.4 && t < 4.2 ? 1 : 0;
        w.chick.wants.flutter = t > 1.5 && t < 4.4 ? 0.8 : 0;
        w.chick.at.y = THREE.MathUtils.lerp(cradle.y + 0.14, GROTTO.origin.y + 0.05, THREE.MathUtils.smoothstep(t, 1.7, 2.8));
      },
      until: (_, t) => t > 4.7,
    },
    {
      // It sees who is there. First its face, then Kael's, and no words
      enter(w) {
        w.performance.look('vael', () => w.hero.figure.face(new THREE.Vector3()));
        w.performance.picture('vael', 'kael', 'face');
      },
      update(w, dt, t) {
        w.chick.wants.shake = w.chick.wants.flutter = 0;
        w.chick.wants.tilt = t > 0.9 && t < 2.3 ? 1 : 0;
        if (passes(0.9, t, dt)) audio.vael('question', w.chick.at);
        if (passes(2.5, t, dt)) w.performance.picture('kael', 'vael', 'face');
      },
      until: (_, t) => t > 3.9,
    },
    converse(lines('a1_hatch', 3, 3), () => ({ ...film(), opening: 'two' })),
    {
      // Breathes in, and out it comes
      enter: (w) => w.performance.picture('vael', 'kael', 'face'),
      update(w, dt, t) {
        const sneeze = t - 1.1;
        w.chick.wants.tilt = 0;
        w.chick.wants.gape = sneeze > -0.55 && sneeze < 0.25 ? 0.8 : 0;
        w.chick.wants.peck = sneeze > 0 && sneeze < 0.25 ? 1 : 0;
        w.chick.wants.shake = sneeze > 0.35 && sneeze < 0.8 ? 0.6 : 0;
        if (passes(1.1, t, dt)) {
          w.sneeze();
          audio.play('vael_hatchling_sneeze', w.chick.at);
          w.performance.mood('kael', 'amused');
        }
      },
      until: (_, t) => t > 2.4,
    },
    converse(lines('a1_hatch', 4, 4), film),
    {
      // An open hand with a fish on it. Vael would like to, but does not know hands yet
      say: lines('a1_hatch', 5, 5),
      enter(w) {
        offering = false;
        w.performance.film({ ...film(), opening: 'two', light: GLOW });
        w.performance.hand(OFFERED, true, 30);
        w.performance.mood('kael', 'warm');
        w.chick.wants.shake = w.chick.wants.gape = w.chick.wants.peck = 0;
      },
      hint: () => FEED,
      update(w, _, t) {
        if (t > 0.3) lay(w);
        w.performance.look('vael', w.fishAt?.clone() ?? OFFERED);
        if (!w.hud.speaking && !offering) { offering = true; w.director.show({ from: (s) => g(1.3 - s * 0.01, 0.66, 1.86), at: g(0.05, 0.47, 1.86), fov: 38, hand: 0.6 }); }
        // Leans in, thinks better of it, leans in again
        w.chick.wants.tilt = Math.sin(t * 1.3) > 0.2 ? -0.7 : 0.2;
        w.chick.wants.crouch = 0.2 + 0.25 * Math.max(0, Math.sin(t * 0.9));
        w.chick.wants.peck = 0.25 * Math.max(0, Math.sin(t * 0.9 + 0.4));
      },
      until: (w, t) => t > 0.8 && w.feet.use,
    },
    {
      // Kael lowers the hand and keeps it still. Vael comes and takes the fish out of it
      enter(w) {
        w.hud.hush();
        w.performance.hand(LOWERED, true, 44);
        w.director.show({ from: (s) => g(1.15 - s * 0.02, 0.5, 1.84), at: g(0.05, 0.36, 1.82), fov: 36, hand: 0.6 });
        w.chick.wants.crouch = w.chick.wants.tilt = w.chick.wants.peck = 0;
        w.chick.goal = g(0.05, 0.03, 1.6);
      },
      update(w, dt, t) {
        const taken = t > 1.7;
        if (!taken) lay(w);
        else if (t < 3.6) w.fishAt = w.chick.mouth(new THREE.Vector3());
        else w.fishAt = undefined;
        w.performance.look('vael', t < 1.9 ? LOWERED : w.hero.figure.face(new THREE.Vector3()));
        w.chick.wants.peck = t > 1.35 && t < 1.9 ? 0.8 : 0;
        w.chick.wants.gape = t > 1.2 && t < 1.7 ? 1 : t > 2.1 && t < 3.9 && Math.sin(t * 13) > 0 ? 0.55 : 0;
        w.chick.wants.flutter = t > 2.4 && t < 3.4 ? 0.6 : 0;
        // The hand stays a moment longer than it has to
        if (passes(2.9, t, dt)) w.performance.hand(undefined);
        if (passes(2.3, t, dt)) w.performance.picture('kael', 'vael', 'face');
        if (passes(3.9, t, dt)) { audio.vael('joy', w.chick.at); w.performance.picture('vael', 'kael', 'face'); }
      },
      until: (_, t) => t > 5,
    },
    {
      // It lies down against Kael's knee as if it had always done so
      enter(w) {
        w.fishAt = undefined;
        w.performance.film({ ...film(), light: GLOW });
        w.chick.goal = g(0.72, 0.03, 2.15);
        w.director.show({ from: (s) => g(2.0 - s * 0.04, 0.85, 0.95), at: g(0.4, 0.5, 2.5), fov: 40, hand: 0.6 });
      },
      update(w, dt) {
        // Kael turns after it, knees and all: a neck alone does not reach so far
        const { x, z } = w.hero.position, off = wrap(Math.atan2(w.chick.at.x - x, w.chick.at.z - z) - w.hero.heading);
        if (Math.abs(off) > 0.45) w.hero.face(w.hero.heading + off, 1 - Math.exp(-0.9 * dt));
        if (w.chick.walking) return;
        w.chick.wants.curl = 1;
        w.purrs(true);
      },
      until: (w, t) => t > 3.4 && !w.chick.walking,
    },
    // Kael looks down at who lies there, and gives them a name
    converse(lines('a1_hatch', 6), () => ({ ...film(), light: BOUNCE })),
    {
      // One last look at the two of them
      enter: (w) => w.director.show({ from: (s) => g(2.3 + s * 0.08, 0.95 + s * 0.05, 0.75 - s * 0.05), at: g(0.4, 0.62, 2.45), fov: 40, hand: 0.4 }),
      until: (_, t) => t > 3.2,
    },
  ],
  end: (w) => { w.performance.hand(undefined); w.performance.release(0); w.hero.still = undefined; },
};

/** Act I. Later acts add their scenes to the story in session.ts in the same way. */
export const ACT_ONE: Readonly<Record<string, Scene<Stage>>> = { a1_hum, a1_nest, a1_defend, a1_hatch };

import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import type { Jet } from '../physics/wind';
import { written } from '../core/copy';
import { FOOT_KEYS, KEYS } from '../play/controls';
import { curve } from '../play/rail';
import { COURT_AT } from '../world/academy';
import { beside, closeUp, over, talk } from './film';
import { dustRing } from '../effects/wash';
import type { Hint, Scene } from './runner';
import { attend, c, HIGH_MOODS, kaelFace, NORTH, onCourt, patrol, SPOT, STANDS, together, TOUCH, vaelFace } from './aether';
import { a3_armory } from './armoryScene';
import { a3_awakening } from './awakeningScene';
import { a3_spar } from './sparScene';
import { trial } from './trialScene';
import type { Stage } from './stage';
import { lines } from './talk';

/** The middle of an open part of the great rings, on the way in. */
const RINGS = new THREE.Vector3(1530, 1770, -1900);
const EYE = new THREE.Vector3(1648, 1712, -1880);
/** The climb: from under the cloud to where its top lies open to the sun, a kilometre before the rings. */
const START = new THREE.Vector3(1694, 950, -75), TOP = new THREE.Vector3(1650, 1470, -930);
/** Warm air that pours up through the clouds. */
const RISE: Jet = { from: [START.x, START.y - 110, START.z + 200], to: [TOP.x, TOP.y + 120, TOP.z - 200], radius: 190, speed: 27 };
const CLIMB: Hint = { text: 'tutorial.climb', keys: [KEYS.up[0]] };

const aloft = (w: Stage, at: THREE.Vector3, heading: number) => {
  w.clear('world');
  w.egg.visible = false;
  w.glow = undefined;
  w.takeWing(at, heading, [RISE]);
  audio.stage = 'scout';
};

/** Cadets sweep past on both sides and fall in ahead of Vael, to show the way. */
function escort(w: Stage, dt: number, t: number): void {
  const { wings, courses } = w.troupe, s = w.flying;
  if (!s) return;
  wings.forEach((wing, i) => {
    if (!wing.flyer) return;
    const [right, up, ahead] = [[17, 4, 27], [-21, 8, 36], [6, 19, 62]][i]!, sway = t * 0.4 + i * 2;
    courses[i] = wing.beside(s, right! + Math.sin(sway) * 4, up! + Math.sin(sway * 1.3) * 2.5, ahead! + Math.cos(sway * 0.7) * 5);
  });
  void dt;
}
const muster = (w: Stage) => {
  const s = w.flying!, p = new THREE.Vector3(s.position.x, s.position.y, s.position.z);
  // Two overtake from behind, one comes head on and turns after them
  ([[34, 12, -52, NORTH, 50], [-38, 20, -70, NORTH, 52], [16, 16, 330, 0, 30]] as const).forEach(([right, up, ahead, heading, speed], i) => {
    w.troupe.wings[i]!.launch(beside(p, NORTH, right, up, ahead), heading, speed);
  });
};

const a3_ascent: Scene<Stage> = {
  place: 'hud.altitude_academy', objective: 'story.objectives.a3_ascent', next: 'a3_welcome',
  begin(w) {
    aloft(w, START, NORTH);
    w.set(HIGH_MOODS.murk, -2.5, 'calm_flight');
    audio.prepare('title', 'vael_grown_roar', 'vael_grown_joy', 'wing_flare');
  },
  // Down out of the warm air
  failed: (w) => !!w.flying && w.flying.position.y < 700,
  steps: [
    {
      say: lines('a3_ascent', 1, 2),
      goal: () => TOP,
      hint: (w) => (w.flying!.pitch < 0.3 ? CLIMB : { text: 'tutorial.flap', keys: KEYS.beat }),
      until: (w) => w.flying!.position.y > 1335 || w.flying!.position.z < TOP.z + 40,
    },
    {
      // Out through the top. The camera waits on the cloud, lets them burst past, and turns after them to the rings
      from(w) {
        aloft(w, new THREE.Vector3(1665, 1330, -745), NORTH);
        w.set(HIGH_MOODS.murk, -2.5, 'calm_flight');
      },
      say: lines('a3_ascent', 3, 3),
      enter(w) {
        const s = w.flying!, p = s.position, going = { x: s.air.x + s.wind.x, y: s.air.y + s.wind.y, z: s.air.z + s.wind.z };
        const end = new THREE.Vector3(1652, 1612, Math.min(p.z - 215, -965));
        const way = curve(p, going, end, { x: 0, y: 6, z: -34 }, 7.6, { effort: (t) => (t < 3.6 ? 1 : 0.25) });
        w.ride!.follow(way);
        // Just beside their way, so near that a wing sweeps over the lens
        const past = way.at(4.1), eye = new THREE.Vector3(past.x + 8.5, past.y + 3.5, past.z - 3);
        w.director.show({ from: (t) => eye.clone().add(new THREE.Vector3(0, t * 1.1, 0)), at: (t) => {
          // Once they are past, the eye runs ahead of them to what they are looking at
          const p = new THREE.Vector3(s.position.x, s.position.y + 1.5, s.position.z), away = THREE.MathUtils.smootherstep(t, 4.3, 7.2) * 0.62;
          const far = eye.distanceTo(p);
          return p.lerp(RINGS.clone().sub(eye).setLength(far).add(eye), away);
        }, fov: (t) => 46 + 16 * THREE.MathUtils.smoothstep(t, 2.6, 6), hand: 1, lag: 11 });
        w.shift(HIGH_MOODS.above, 3.2);
      },
      update(w, _, t) {
        if (t > 4.8 && !w.troupe.wings[0]!.flyer) muster(w);
        if (t > 2 && t < 2.1) audio.vael('joy', w.hero.position);
        escort(w, 0, t);
      },
      until: (w) => w.ride!.guided === undefined,
    },
    {
      from(w) {
        aloft(w, new THREE.Vector3(1652, 1640, -1060), NORTH);
        w.set(HIGH_MOODS.above, -2.5, 'title');
        muster(w);
      },
      say: lines('a3_ascent', 4),
      enter(w) {
        w.director.release(2.6);
      },
      update: (w, dt, t) => escort(w, dt, t + 7),
      goal: () => EYE,
      hint: () => ({ text: 'tutorial.bank', keys: [KEYS.left[0], KEYS.right[0]] }),
      until: (w) => w.flying!.position.z < EYE.z + 25,
    },
    {
      update: (w, dt, t) => escort(w, dt, t + 40),
      goal: () => c(0, 6, 34),
      hint: (w) => (w.near(TOUCH, 260) ? { text: 'tutorial.land', keys: KEYS.flare } : undefined),
      until: (w) => w.near(TOUCH, 122),
    },
    {
      // They come in out of the rings, brake with everything they have, and stand
      enter(w) {
        const s = w.flying!, going = { x: s.air.x, y: s.air.y, z: s.air.z }, end = TOUCH.clone().setY(TOUCH.y + STANDS);
        const seconds = THREE.MathUtils.clamp((w.hero.position.distanceTo(TOUCH) / Math.max(s.airspeed, 18)) * 1.75, 4.6, 7.5);
        w.ride!.follow(curve(s.position, going, end, { x: 0, y: -1.6, z: -1.2 }, seconds, { facing: NORTH, flare: (t) => (t > seconds * 0.55 ? 1 : 0), effort: (t) => (t > seconds * 0.6 ? 0.95 : 0.1) }));
        w.director.show({ from: (t) => c(-6.4, 1.15 + t * 0.05, 7.2), at: () => new THREE.Vector3(s.position.x, s.position.y + 0.4, s.position.z), fov: (t) => 50 - 8 * THREE.MathUtils.smoothstep(t, 0, seconds), hand: 1, lag: 9 });
      },
      update(w, _, t) {
        // The others pull up and away over the seats
        const { wings, courses } = w.troupe;
        wings.forEach((wing, i) => { if (wing.flyer) courses[i] = { to: beside(COURT_AT, NORTH, [260, -240, 60][i]!, 150 + i * 30, 240), pace: 34 }; });
        void t;
      },
      until: (w) => w.ride!.guided === undefined,
    },
    {
      enter(w) {
        w.alight(TOUCH, NORTH);
        audio.play('wing_flare', TOUCH, { speed: 0.8 });
      },
      update(w, _, t) {
        w.chick.wants.crouch = t < 0.5 ? 0.35 : 0;
        w.chick.wants.shake = t > 1.1 && t < 1.9 ? 0.4 : 0;
        w.chick.watch = c(0.6, 1.7, 2);
      },
      until: (_, t) => t > 2.6,
    },
  ],
};

const flat = (a: THREE.Vector3, b: THREE.Vector3) => Math.hypot(a.x - b.x, a.z - b.z);
const muzzle = (w: Stage) => w.chick.mouth(new THREE.Vector3());
/** Metres from which a hand can be laid on Vael, and from which Kael can climb up. */
const HAND = 1.9, SADDLE = 4.2;
/** The storm in Vael. */
const STATIC = new THREE.Color(0.32, 0.62, 1);
const toKael = (w: Stage) => Math.atan2(w.hero.position.x - w.troupe.soren.at.x, w.hero.position.z - w.troupe.soren.at.z);
/** Soren has set the task: before that, nobody rides off. */
const offered = (w: Stage) => w.hud.left < 2;
let called = false, answered = false;

const a3_welcome: Scene<Stage> = {
  place: 'hud.altitude_academy', objective: 'story.objectives.a3_welcome', next: 'a3_trials',
  begin(w) {
    onCourt(w);
    w.chick.put(TOUCH, NORTH, 1);
    w.hero.put(c(-2.7, 0, 16.6), NORTH);
  },
  update: (w) => patrol(w, w.time),
  steps: [
    {
      say: lines('a3_welcome', 1, 1),
      enter(w) {
        w.hero.still = 'idle';
        w.director.show({ from: (t) => c(17 - t * 0.7, 8.5 - t * 0.35, 33 - t * 0.5), at: (t) => c(-2.5, 3 + t * 0.1, -2), fov: 52, hand: 0.4 });
      },
      update: attend,
      until: (_, t) => t > 4.8,
    },
    {
      enter(w) { called = false; w.hero.still = undefined; w.director.release(1.6); },
      update(w) {
        attend(w);
        // Astrid does not wait until they are there
        if (!called && w.near(c(0, 0, 4.6), 11)) {
          called = true;
          w.troupe.astrid.gesture('wave');
          w.say(lines('a3_welcome', 2, 2));
        }
        // Vael follows, half a step behind
        if (!w.chick.walking && w.hero.position.z < w.chick.at.z - 5.5) w.chick.goal = w.hero.position.clone().add(new THREE.Vector3(2.5, 0, 4.4)).setY(COURT_AT.y);
      },
      goal: () => c(0, 1.8, 3.4),
      until: (w) => w.near(c(0, 0, 4.6), 2.4),
    },
    talk(lines('a3_welcome', 3, 3), {
      '03': (w) => closeUp(kaelFace(w), -0.55),
    }, {
      from(w) {
        onCourt(w);
        together(w);
      },
      enter(w) {
        together(w);
        attend(w);
        // The player's own view would show for a moment between the walk and the first line
        w.director.show(over(kaelFace(w), w.troupe.astrid, 1, 34));
      },
      update: attend,
    }),
    {
      // Soren wants to see what is between the two, and it is the player who shows it: a hand on Vael's muzzle
      from(w) {
        onCourt(w);
        together(w);
      },
      say: lines('a3_welcome', 4, 5),
      enter(w) {
        w.hero.still = undefined;
        w.director.drop();
        w.hero.put(SPOT.kael, 0.25);
        w.chick.goal = SPOT.near.clone();
      },
      update(w) {
        attend(w);
        const { soren } = w.troupe;
        if (w.hud.line?.includes('04')) return;
        soren.gaze.at = vaelFace(w).face;
        w.chick.watch = kaelFace(w).face;
        if (!soren.goal && soren.at.distanceTo(SPOT.witness) > 0.2) soren.goal = { to: SPOT.witness.clone(), facing: -1.2 };
        // The head comes down as Kael comes closer
        w.chick.wants.bow = w.chick.walking ? 0 : 1.1 * (1 - THREE.MathUtils.smoothstep(flat(w.hero.position, muzzle(w)), 1.2, 3.4));
      },
      goal: (w) => muzzle(w).add(new THREE.Vector3(0, 0.7, 0)),
      hint: (w) => (!w.hud.speaking && !w.chick.walking && flat(w.hero.position, muzzle(w)) < HAND ? { text: written('tutorial.touch') ? 'tutorial.touch' : 'names.vael', keys: FOOT_KEYS.use } : undefined),
      until: (w, t) => t > 0.6 && !w.hud.speaking && !w.chick.walking && w.feet.use && flat(w.hero.position, muzzle(w)) < HAND,
    },
    {
      // The hand comes to rest, and the storm in Vael answers it
      enter(w) {
        const { chick, hero } = w, way = chick.at.clone().sub(hero.position).setY(0).normalize();
        hero.put(muzzle(w).setY(COURT_AT.y).addScaledVector(way, -0.74), Math.atan2(way.x, way.z));
        hero.still = 'idle';
        const side = new THREE.Vector3(way.z, 0, -way.x), middle = hero.position.clone().addScaledVector(way, 0.55);
        // From the side on which Soren does not stand, so that the old rider looks on between the two
        if (side.dot(w.troupe.soren.at.clone().sub(middle)) > 0) side.negate();
        w.director.show({ from: (t) => middle.clone().addScaledVector(side, 2.5 - t * 0.05).addScaledVector(way, -0.55).setY(COURT_AT.y + 1.6), at: middle.clone().setY(COURT_AT.y + 1.42), fov: 40, hand: 0.6, ease: 0.9 });
        answered = false;
      },
      update(w, dt, t) {
        const { chick, hero, troupe: { soren } } = w, nose = muzzle(w), way = nose.clone().sub(hero.position).setY(0);
        attend(w);
        chick.watch = kaelFace(w).face;
        chick.wants.bow = THREE.MathUtils.clamp(chick.wants.bow + dt * 0.8 * (nose.y - hero.position.y - 1.32), 0, 1.6);
        w.troupe.kael.at = nose;
        soren.gaze.at = nose;
        if (t > 0.5) hero.still = 'touch';
        hero.reach = nose.clone().addScaledVector(way.normalize(), -0.09).add(new THREE.Vector3(0, 0.05, 0));
        if (t > 1.3 && !answered) {
          answered = true;
          w.spark(nose, 26, 1.4);
          w.bristle(5, 1.5);
          audio.vael('chirp', nose);
          w.say(lines('a3_welcome', 6, 6));
        }
        // It runs on along the frills for as long as the hand lies there
        chick.wants.tilt = answered ? 0.25 : 0;
        if (!answered) return;
        if (Math.random() < dt * 9) w.spark(nose, 9, 1);
        if (Math.random() < dt * 9) w.bristle(1, 1.6);
        // Its blue light on hand, face and scales, strongest when it first leaps
        const flash = 0.35 + 0.65 * Math.exp(-(t - 1.3) * 1.6);
        w.glow = { at: nose.clone().addScaledVector(way, -0.12).setY(nose.y + 0.16), colour: STATIC, strength: 5 * flash * (0.65 + 0.35 * Math.sin(t * 31) * Math.sin(t * 17)), size: 0.35, haze: 0 };
      },
      until: (w, t) => t > 2 && answered && !w.hud.speaking,
    },
    talk(lines('a3_welcome', 7, 7), {
      // From the dragon to its rider, and Kael to him
      '07': (w) => closeUp({ get face() { return w.troupe.soren.face; }, heading: toKael(w) }, 0.5, 1.8),
    }, {
      from(w) {
        onCourt(w);
        together(w);
        w.chick.put(SPOT.near, NORTH + 0.12, 1);
        w.troupe.soren.put(SPOT.witness, -1.2, 'listen');
      },
      enter(w) {
        const { soren } = w.troupe;
        w.glow = undefined;
        w.chick.wants.bow = w.chick.wants.tilt = 0;
        w.hero.put(w.hero.position.clone(), Math.atan2(soren.at.x - w.hero.position.x, soren.at.z - w.hero.position.z));
        w.hero.still = 'idle';
        soren.goal = { to: soren.at.clone(), facing: toKael(w) };
      },
      update: attend,
    }),
    {
      // The two of them talk on while the player is free, and whoever wants to prove something climbs up
      say: lines('a3_welcome', 8, 10),
      enter(w) {
        w.hero.still = undefined;
        w.director.drop();
        w.hero.put(w.hero.position.clone(), toKael(w) + Math.PI);
      },
      update: attend,
      goal: (w) => w.chick.at.clone().setY(w.chick.at.y + 2.7),
      hint: (w) => (w.near(w.chick.at, SADDLE) && offered(w) ? { text: 'hud.mount_prompt', keys: FOOT_KEYS.use } : undefined),
      until: (w, t) => t > 0.6 && offered(w) && w.feet.use && w.near(w.chick.at, SADDLE),
    },
    {
      // Kael's answer comes from the saddle
      enter(w) {
        const { chick } = w;
        w.mount();
        // Close beside the face and level with it, or Vael's horns stand before it. Where that is shows once Kael sits
        const head = w.parts.rider?.object.getObjectByName('head'), face = beside(chick.at, chick.heading, 0, 2.7, 0.3);
        const seen = (t: number) => (head && t < 0.2 ? head.getWorldPosition(face) : face);
        w.director.show({ from: (t) => beside(seen(t), chick.heading, -2.2 + t * 0.04, 0.3, 1.25), at: (t) => beside(seen(t), chick.heading, 0, -0.1, 0.1), fov: 34, hand: 0.6 });
        w.say(lines('a3_welcome', 11, 11));
      },
      update(w, _, t) {
        attend(w);
        // The head goes down, out of the way of Kael's
        w.chick.watch = beside(w.chick.at, w.chick.heading, 1.5, 0.4, 7);
        w.chick.wants.bow = 1.6;
        if (t > 0.7 && t < 0.8) audio.vael('joy', w.chick.at);
      },
      until: (w, t) => t > 1.5 && !w.hud.speaking,
    },
  ],
  end: (w) => { w.hero.still = undefined; w.director.drop(); },
};

/** Where Vael waits with Kael in the saddle, before the edge that faces the rings, and looks out at them. */
const SADDLED = c(0, 0, 13), OUT = 0;
let off: number | undefined;
/** Off the ground in one leap, over the edge and up. The camera stays behind with those who stay. */
function spring(w: Stage): void {
  const from = SADDLED.clone().setY(SADDLED.y + STANDS), end = beside(from, OUT, -6, 19, 62);
  w.takeWing(from, OUT);
  w.parts.vael.ease(0.35);
  w.ride!.follow(curve(from, { x: 0, y: 5, z: 2 }, end, { x: 0, y: 7, z: 34 }, 3.4, { effort: () => 1 }));
  dustRing(SADDLED, 1);
  audio.play('wing_flare', SADDLED, { speed: 0.9 });
  audio.vael('joy', SADDLED);
  const s = w.flying!;
  w.director.show({ from: (t) => beside(SADDLED, OUT, 1.8, 3.4 - Math.min(t, 1) * 0.9, -5.8), at: () => new THREE.Vector3(s.position.x, s.position.y + 0.6, s.position.z), fov: 52, hand: 1.2, lag: 7, ease: 0.3 });
}

const a3_trials: Scene<Stage> = {
  place: 'hud.altitude_academy', objective: 'story.objectives.a3_trials', next: 'a3_armory',
  begin(w) {
    onCourt(w);
    w.hero.put(SADDLED, OUT);
    w.chick.put(SADDLED, OUT, 1);
    w.mount();
    w.troupe.soren.put(beside(SADDLED, OUT, 1.95, 0, 2.7), Math.PI - 0.6, 'listen');
    w.troupe.astrid.put(beside(SADDLED, OUT, -3.4, 0, 5.6), Math.PI + 0.55, 'idle');
  },
  steps: [
    talk(lines('a3_trials', 1, 1), {}, {
      // From the saddle, past Kael, down at the old rider who looks up, with nothing but sky behind. It is there before the first word
      enter: (w) => w.director.show({ from: (t: number) => beside(SADDLED, OUT, 1.5 - t * 0.03, 2.4, -1.25 + t * 0.03), at: beside(SADDLED, OUT, 1.25, 1.72, 2.7), fov: 40, hand: 0.6 }),
      update(w) {
        attend(w);
        patrol(w, w.time);
        w.chick.watch = beside(SADDLED, OUT, -1, 3, 12);
      },
    }),
    {
      // "Begin whenever you're ready": the player does, and Vael springs off the court towards the rings
      say: lines('a3_trials', 2, 2),
      enter(w) {
        off = undefined;
        w.director.show({ from: (t) => beside(SADDLED, OUT, 1.9 - Math.min(t, 6) * 0.05, 3.5, -5.6), at: beside(SADDLED, OUT, 0.2, 2.2, 9), fov: 50, hand: 0.6, ease: 1.2 });
      },
      update(w, dt, t) {
        patrol(w, w.time);
        if (off === undefined) {
          attend(w);
          w.chick.wants.crouch = t > 0.8 ? 0.5 : 0;
          w.chick.watch = beside(SADDLED, OUT, 0, 6, 60);
          if (t < 0.8 || !w.feet.jump) return;
          off = t;
          spring(w);
          return;
        }
        w.troupe.soren.gaze.at = w.troupe.astrid.gaze.at = w.hero.position;
        if (t - off > 2.3) w.dim = Math.min(1, w.dim + dt / 0.5);
      },
      hint: () => (off === undefined ? { text: 'tutorial.takeoff', keys: FOOT_KEYS.jump } : undefined),
      until: (w) => w.dim >= 1,
    },
    trial('rings', { gate: [5, lines('a3_trials', 3, 3)] }),
    trial('dive', { gate: [8, lines('a3_trials', 4, 4)] }),
    trial('thermal'),
    trial('catch', { end: lines('a3_trials', 5) }),
  ],
  end: (w) => { w.trial.clear(); w.director.drop(); },
};

export const ACT_THREE: Readonly<Record<string, Scene<Stage>>> = { a3_ascent, a3_welcome, a3_trials, a3_armory, a3_spar, a3_awakening };

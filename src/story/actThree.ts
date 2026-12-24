import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import { MOODS, type Mood } from '../light/moods';
import type { Jet } from '../physics/wind';
import { FOOT_KEYS, KEYS } from '../play/controls';
import { curve } from '../play/rail';
import { COURT_AT } from '../world/academy';
import { beside, closeUp, over, talk, type Face } from './film';
import type { Hint, Scene } from './runner';
import { Site } from './sets';
import type { Stage } from './stage';

/** Light of the high places: a low sun, thin blue air, and a sea of cloud that lights everyone from below. */
export const HIGH_MOODS = {
  /** Inside the cloud: grey, close and cold. */
  murk: { height: 13, haze: 3, cover: 0.9, low: 1.7, veil: 0.8, storm: 0.12, mist: 0.006, swell: 0.7, key: -0.35 },
  /** Out of it: the first morning above the world. */
  above: { ...MOODS.academy_gold, height: 11, haze: 2.6, cover: 0.3, low: 1.3, veil: 0.04, mist: 0.00009, key: 0 },
  /** Noon on the court. */
  court: { ...MOODS.academy_gold, height: 32, haze: 2.2, cover: 0.34, low: 1.05, veil: 0.06, mist: 0.0001, key: 0.1 },
} satisfies Record<string, Mood>;

/** The amphitheatre's floor: z runs out to the edge that faces the rings, x to the east. */
const FLOOR = new Site(COURT_AT, 0);
const c = (x: number, y: number, z: number) => FLOOR.at(x, y, z);
const NORTH = Math.PI;
/** The middle of an open part of the great rings, on the way in. */
const RINGS = new THREE.Vector3(1530, 1770, -1900);
const EYE = new THREE.Vector3(1648, 1712, -1880);
/** Where Vael comes down. */
const TOUCH = c(0, 0, 19);
/** Vael's middle is this high when standing. */
const STANDS = 1.45;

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
      say: ['dialogue.a3_ascent.01_kael', 'dialogue.a3_ascent.02_kael'],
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
      say: ['dialogue.a3_ascent.03_kael'],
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
      say: ['dialogue.a3_ascent.04_cadet', 'dialogue.a3_ascent.05_kael'],
      enter(w) {
        w.director.release(2.6);
        audio.mood('title', 4);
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

/** Where everyone stands to talk. Kael faces north, Soren and Astrid south. */
const SPOT = { kael: c(0, 0, 5.7), soren: c(0.75, 0, 3), astrid: c(-1.45, 0, 2.75), vael: c(2.5, 0, 9.9) };
const kaelFace = (w: Stage): Face => ({ face: w.hero.figure.object.getObjectByName('head')!.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.09, -0.06)), heading: w.hero.heading });
const vaelFace = (w: Stage): Face => ({ face: w.parts.vael.object.getObjectByName('head')!.getWorldPosition(new THREE.Vector3()), heading: w.chick.heading });

const onCourt = (w: Stage) => {
  w.clear('world');
  w.egg.visible = false;
  w.glow = undefined;
  // Three people whose faces fill the picture leave less for scales
  w.crowded();
  w.set(HIGH_MOODS.court, 1.55, 'title');
  audio.stage = 'scout';
  const { astrid, soren } = w.troupe;
  soren.put(SPOT.soren, 0.1, 'listen');
  astrid.put(SPOT.astrid, 0.35, 'idle');
  w.troupe.stable(0, c(-7.6, 0, -3.6), 0.5);
  w.troupe.stable(1, c(15, 0, -13), -0.7);
  w.troupe.wings[2]!.launch(new THREE.Vector3(1420, 1790, -2000), 1.2);
};
/** Kael before Soren, with Vael looking over the shoulder. */
const together = (w: Stage) => {
  w.hero.put(SPOT.kael, NORTH);
  w.hero.still = 'idle';
  w.chick.put(SPOT.vael, NORTH + 0.12, 1);
};
/** One rides rounds before the rings, for whoever looks up. */
const patrol = (w: Stage, time: number) => {
  const a = time * 0.16;
  w.troupe.courses[2] = { to: new THREE.Vector3(1530 + Math.sin(a) * 170, 1770 + Math.sin(a * 2.3) * 25, -2010 + Math.cos(a) * 80), pace: 27 };
};
/** Everyone looks at whoever speaks, and the speaker at whom it concerns. */
const attend = (w: Stage) => {
  const { astrid, soren, kael, mounts } = w.troupe, { line } = w.hud, who = line?.slice(line.lastIndexOf('_') + 1), mine = kaelFace(w).face;
  const talking = who === 'astrid' ? astrid.face : who === 'kael' ? mine : soren.face;
  astrid.gaze.at = who === 'astrid' ? mine : talking;
  soren.gaze.at = who === 'soren' ? mine : talking;
  kael.at = who === 'kael' ? astrid.face : talking;
  w.chick.watch = who === 'kael' ? mine : talking;
  mounts[0]!.watch = vaelFace(w).face;
  mounts[1]!.watch = talking;
};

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
      say: ['dialogue.a3_welcome.01_cadet'],
      enter(w) {
        w.hero.still = 'idle';
        w.director.show({ from: (t) => c(17 - t * 0.7, 8.5 - t * 0.35, 33 - t * 0.5), at: (t) => c(-2.5, 3 + t * 0.1, -2), fov: 52, hand: 0.4 });
      },
      update: attend,
      until: (_, t) => t > 6,
    },
    {
      enter(w) { w.hero.still = undefined; w.director.release(1.6); },
      update(w) {
        attend(w);
        // Vael follows, half a step behind
        if (!w.chick.walking && w.hero.position.z < w.chick.at.z - 5.5) w.chick.goal = w.hero.position.clone().add(new THREE.Vector3(2.5, 0, 4.4)).setY(COURT_AT.y);
      },
      goal: () => c(0, 1.8, 3.4),
      until: (w) => w.near(c(0, 0, 4.6), 2.4),
    },
    talk(['dialogue.a3_welcome.02_astrid', 'dialogue.a3_welcome.03_kael', 'dialogue.a3_welcome.04_astrid'], {
      '02': (w) => over(kaelFace(w), w.troupe.astrid, 1, 34),
      '03': (w) => closeUp(kaelFace(w), -0.55),
      '04': (w) => closeUp(w.troupe.astrid, 0.5),
    }, {
      from(w) {
        onCourt(w);
        together(w);
      },
      enter(w) {
        together(w);
        attend(w);
        w.troupe.astrid.gesture('wave');
      },
      update: attend,
    }),
    talk(['dialogue.a3_welcome.05_soren', 'dialogue.a3_welcome.06_soren'], {
      // He steps past Kael, up to the dragon
      '05': (w) => ({ from: c(-0.75, 1.72, 7.4), at: () => w.troupe.soren.face.add(new THREE.Vector3(0, -0.12, 0)), fov: 32, lag: 4, hand: 0.7 }),
      '06': () => ({ from: (t: number) => c(6.6 - t * 0.05, 1.75, 5.6), at: c(2.3, 1.72, 5.75), fov: 33, hand: 0.6 }),
    }, {
      update(w, dt, t) {
        attend(w);
        const { soren } = w.troupe, v = vaelFace(w).face;
        soren.gaze.at = v;
        if (t > 1.6 && t < 1.8) w.chick.goal = SPOT.vael.clone().add(new THREE.Vector3(-0.15, 0, -1.25));
        w.chick.watch = soren.face;
        if (t > 1.2 && !soren.goal && soren.at.distanceTo(c(2.2, 0, 4.75)) > 0.2) soren.goal = { to: c(2.2, 0, 4.75), facing: 0.1 };
        const second = w.hud.line?.includes('06') || t > 5;
        w.chick.wants.crouch = second ? 0.45 : 0.1;
        w.chick.wants.tilt = second ? 0.35 : 0;
        soren.right.to = second ? v.clone().add(new THREE.Vector3(-0.05, -0.22, -0.72)) : undefined;
        if (second && Math.random() < dt * 5) w.spark(v.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.7, 0.2, (Math.random() - 0.5) * 0.6)), 7, 0.8);
      },
    }),
    talk(['dialogue.a3_welcome.07_soren', 'dialogue.a3_welcome.08_soren', 'dialogue.a3_welcome.09_astrid', 'dialogue.a3_welcome.10_soren', 'dialogue.a3_welcome.11_kael'], {
      '07': (w) => closeUp(w.troupe.soren, 0.5, 1.8),
      '08': (w) => closeUp(kaelFace(w), -0.45, 1.7),
      '09': (w) => closeUp(w.troupe.astrid, 0.45),
      '10': (w) => closeUp(w.troupe.soren, 0.62),
      '11': () => ({ from: (t: number) => c(-0.5 + t * 0.1, 1.15, 2.6), at: c(1.15, 1.95, 7.5), fov: 42, hand: 0.6 }),
    }, {
      enter(w) {
        w.troupe.soren.right.to = undefined;
        w.troupe.soren.goal = { to: SPOT.soren.clone(), facing: 0.1 };
        w.chick.wants.crouch = w.chick.wants.tilt = 0;
      },
      update: attend,
    }),
  ],
  end: (w) => { w.hero.still = undefined; w.director.drop(); },
};

export const ACT_THREE: Readonly<Record<string, Scene<Stage>>> = { a3_ascent, a3_welcome };
void FOOT_KEYS;

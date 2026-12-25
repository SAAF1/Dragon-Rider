import * as THREE from 'three/webgpu';
import { clash } from './clash';
import { audio } from '../audio';
import { beside as near, closeUp } from './film';
import type { CopyKey } from '../core/copy';
import { written } from '../core/copy';
import { FOOT_KEYS, KEYS } from '../play/controls';
import { aloft, filmed } from './aloft';
import type { Hint, Scene, Step } from './runner';
import { inSaddle } from './saddle';
import { FLOOR } from './aether';
import type { Shot as Picture } from '../play/director';
import { Spire } from './spire';
import { LAMP, type Stage } from './stage';
import { lines } from './talk';
import { EYE, flyTo, STORM_STEPS, type Shot, type StormStage } from './stormStage';

const { lerp, smootherstep, clamp } = THREE.MathUtils;
const SIPHON: Hint = { text: 'tutorial.siphon', keys: [KEYS.siphon[0]] };
const BREATH: Hint = { text: 'tutorial.breath_charge', keys: [KEYS.breath[0]] };
const GUST: Hint = { text: 'tutorial.gust', keys: [KEYS.gust[0]] };
const VAULT: Hint = { text: 'tutorial.vault', keys: [KEYS.vault[0]] };
const STRIKE: Hint = { text: 'tutorial.clear_ice', keys: [FOOT_KEYS.tool[0]] };
const CALL: Hint = { text: 'hud.whistle_catch', keys: [FOOT_KEYS.use[0]] };
const act = (w: Stage) => w.storm!;
const quiet = (w: Stage) => !w.hud.speaking;
const [WEST, NORTH, SUMMIT] = [0, 1, 2] as const;

/** The curtain stays down until everything that Act IV needs has been fetched. */
const FETCH: Step<Stage> = {
  enter: (w) => { w.dim = 1; },
  update: (w) => { w.dim = 1; w.fetchStorm(); },
  until: (w) => w.fetchStorm(),
};
/** In every step the curtain goes up again, unless a scene wants the dark. */
const lift = (w: Stage, dt: number) => {
  if (w.stormy) w.dim = clamp(w.dim + (act(w).dark ? dt / 0.35 : -dt / 0.9), 0, 1);
};

/** Clear the stage for the storm, with the first so many beacons lit. */
function enterStorm(w: Stage, lit: number, tune: 'fight' | 'last_fight' | 'calm_flight' = 'fight'): StormStage {
  w.clear();
  w.egg.visible = false;
  w.glow = undefined;
  w.ledge.object.visible = false;
  w.stormy = true;
  const s = act(w);
  s.stand(lit);
  // Whoever will speak from afar
  void (lit === 1 ? s.callAstrid() : s.callSoren());
  s.spire?.dispose();
  s.spire = undefined;
  w.parts.vael.become('tier_2_soarer');
  s.skirmish.ember = 0.12;
  w.set(STORM_STEPS[lit]!, 2.4, tune);
  audio.stage = 'grown';
  w.dim = 1;
  return s;
}
const begin = (w: Stage) => {
  // Until the cast is here there is nothing to set up but the dark
  w.clear();
  w.egg.visible = false;
  w.hero.put(new THREE.Vector3(-1601, 283.4, 518.6), 0);
  w.hero.still = 'idle';
  w.set(STORM_STEPS[0]!, 2.4, 'fight');
  w.dim = 1;
};
const beaten = (w: Stage) => {
  if (!w.storm || w.storm.downs < 3) return false;
  w.hud.tell('combat.defeat_title');
  return true;
};
const heading = (from: THREE.Vector3, to: THREE.Vector3) => Math.atan2(to.x - from.x, to.z - from.z);

/** Vael circles a beacon by themselves while the camera is elsewhere. */
const circling = (w: Stage, i: number, wide = 125, up = 40): NonNullable<Shot['fly']> => (pilot) => {
  const { mouth } = act(w).beacons[i]!, { position: p } = w.ride!.state, a = Math.atan2(p.x - mouth.x, p.z - mouth.z) + 0.7;
  flyTo(pilot, w.ride!.state, { x: mouth.x + Math.sin(a) * wide, y: mouth.y + up, z: mouth.z + Math.cos(a) * wide }, 0.7);
};

/** The head of Ignis-Maw from close before it, a little below, so that its crown stands against the light behind. */
const onMaw = (w: Stage, eye: THREE.Vector3, at: THREE.Vector3, ahead: number, right: number, up: number) => {
  const { who: { mouth }, puppet: { attitude: { heading: h } } } = act(w).tyrant!, head = new THREE.Vector3(mouth.x, mouth.y, mouth.z);
  eye.copy(near(head, h, right, up, ahead));
  at.copy(near(head, h, 0, 1.4, -2.5));
};

/** The hearth catches: from close under the lantern, looking up as the pillar goes, then out and back until the torn sky is all in the picture. */
function ignition(w: Stage, i: number, seconds = 7.5): Shot {
  const { mouth, size } = act(w).beacons[i]!, cam = w.parts.camera.position, from = Math.atan2(cam.x - mouth.x, cam.z - mouth.z);
  return {
    seconds, in: 0.5, out: 1.6, fov: 62, fly: circling(w, i),
    pose(t, eye, at) {
      const back = smootherstep(t, 0.9, seconds - 0.5), a = from + 0.35 + t * 0.045, r = lerp(52 * size, 330, back);
      eye.set(mouth.x + Math.sin(a) * r, mouth.y + lerp(-9, 46, back), mouth.z + Math.cos(a) * r);
      at.set(mouth.x, mouth.y + lerp(16, 118, smootherstep(t, 0.2, 2.4)), mouth.z);
    },
  };
}

/** Ice off, fire on: the last part of every beacon that is lit from the saddle. */
const lightUp = (i: number, need: number, say: readonly CopyKey[]): Step<Stage>[] => [
  {
    say,
    goal: (w) => act(w).beacons[i]!.mouth,
    hint: () => BREATH,
    update: (w, dt) => { act(w).thaw(i, need, dt); },
    until: (w) => act(w).beacons[i]!.ice.value <= 0 || act(w).beacons[i]!.lit,
  },
];

const a4_maelstrom: Scene<Stage> = {
  place: 'hud.altitude_crown', objective: 'story.objectives.a4_maelstrom', next: 'a4_beacon_1', begin, failed: beaten, update: lift,
  steps: [
    FETCH,
    {
      from: () => undefined,
      say: lines('a4_maelstrom', 1, 2),
      enter(w) {
        const s = enterStorm(w, 0, 'calm_flight'), at = RING.clone();
        s.gale = 0.25;
        s.strikes = 2.4;
        // Off the Ring on its launch jetstream, Astrid on the port wing
        s.ride(at, LAUNCH, [{ from: [RING.x, RING.y - 20, RING.z], to: [-260, 2130, -2000], radius: 260, speed: 22 }], 0.1);
        void s.callAstrid().then((friend) => friend.put(at.clone().add(new THREE.Vector3(Math.cos(LAUNCH) * 26, 3, -Math.sin(LAUNCH) * 26)), LAUNCH, 40));
        w.shift({ ...STORM_STEPS[0]!, veil: 0.72, storm: 0.7, key: -0.9, cover: 0.8 }, 0.01);
        // Both of them, small before the wall that they fly at. The camera comes down behind them and joins the flight
        s.film({
          seconds: 60, fov: 58, fly: (pilot) => flyTo(pilot, w.ride!.state, { x: -260, y: 2090, z: -2000 }, 0.5),
          pose(t, eye, at) {
            const p = w.ride!.state.position, near = smootherstep(t, 0, 13), a = LAUNCH + Math.PI + lerp(-0.62, -0.2, near), out = lerp(62, 27, near);
            const mx = p.x + Math.cos(LAUNCH) * 8, mz = p.z - Math.sin(LAUNCH) * 8;
            eye.set(mx + Math.sin(a) * out, p.y + lerp(15, 5, near), mz + Math.cos(a) * out);
            at.set(mx + Math.sin(LAUNCH) * 60, p.y + lerp(10, 3, near), mz + Math.cos(LAUNCH) * 60);
          },
        });
      },
      update(w, dt) { beside(w, dt); },
      goal: () => new THREE.Vector3(-260, 2140, -2000),
      until: (w, t) => t > 9 && quiet(w),
    },
    // What the two of them would rather not say, wing to wing before the wall
    aloft(lines('a4_maelstrom', 3), {
      '03': (w) => onAstrid(w),
      '04': (w) => onAstrid(w, 24),
      // From above the horns: in this gale the wings beat hard, and would sweep through a camera beside Kael
      '05': (w) => overHorns(w),
    }, (w) => (pilot) => {
      // Straight on, however long they talk
      const { state } = w.ride!, { x, z } = state.position;
      flyTo(pilot, state, { x: x + Math.sin(LAUNCH) * 600, y: 2090, z: z + Math.cos(LAUNCH) * 600 }, 0.2);
    }, 2.2, {
      update(w, dt) {
        beside(w, dt);
        across(w, w.hud.talk.cue?.id !== '04');
        // The lantern on Vael's winch, as a film would have it
        const s = act(w);
        s.lamp = w.hud.talk.cue?.id === '05' ? lampOn(() => w.parts.rider!.face, () => w.ride!.flyer.drawn.heading, 1, 1.1) : undefined;
      },
    }),
    {
      enter: (w) => { act(w).lamp = undefined; across(w, false); w.shift(STORM_STEPS[0]!, 9); w.storm!.astrid?.roll(-1); audio.vael('chirp', w.hero.position); },
      update(w, dt, t) { beside(w, dt, t > 2.5); act(w).gale = lerp(0.25, 1, clamp(t / 12, 0, 1)); },
      goal: () => new THREE.Vector3(-260, 2140, -2000),
      until: (_, t) => t > 7,
    },
    {
      // Into the wall. The wings learn what thunderclouds are for
      update(w, dt) { beside(w, dt, true); },
      goal: (w) => (act(w).skirmish.fight!.storm.here > 0.1 ? undefined : cloudAhead(w)),
      hint: (w) => (act(w).skirmish.fight!.storm.here > 0.06 ? SIPHON : { text: 'tutorial.climb', keys: [KEYS.up[0]] }),
      until: (w) => act(w).skirmish.fight!.storm.charge > 0.55 && w.hero.position.y > 1900,
    },
    {
      // Three dark towers, one stroke of lightning after another behind them
      say: ['dialogue.barks.beacon_sight.01_kael'],
      enter(w) {
        const s = act(w);
        s.strikes = 0;
        s.astrid?.dragon.hide();
        s.film({
          // Three cuts, each to a tower from below with the storm behind it
          seconds: 9, out: 1.2, fov: 44, fly: (pilot) => flyTo(pilot, w.ride!.state, { x: EYE.x + 200, y: 2330, z: EYE.z + 350 }, 0.6),
          pose(t, eye, at) {
            const i = Math.min(2, Math.floor(t / 3)), u = t - i * 3, { mouth, size } = s.beacons[i]!, a = [0.7, -0.5, 0.35][i]! + u * 0.035, r = (250 - u * 9) * size;
            eye.set(mouth.x + Math.sin(a) * r, mouth.y - 120 * size + u * 4, mouth.z + Math.cos(a) * r);
            at.set(mouth.x, mouth.y - 22 * size, mouth.z);
          },
        });
      },
      update(w, _, t) {
        const s = act(w), n = Math.floor((t + 2.4) / 3), before = Math.floor((t + 2.35) / 3);
        if (n === before || n < 1 || n > 3) return;
        const m = ORDER(w, n - 1), a = [0.7, -0.5, 0.35][n - 1]! + Math.PI + 0.16;
        s.thunder(new THREE.Vector3(m.x + Math.sin(a) * 290, m.y - 170, m.z + Math.cos(a) * 290));
      },
      until: (w, t) => t > 9.5 && quiet(w),
    },
  ],
  end: (w) => { w.storm?.astrid?.dragon.hide(); },
};
/** Above the Aether Ring, where its launch jetstream begins, and the way from there into the storm. */
const RING = new THREE.Vector3(1180, 1880, -1960), LAUNCH = Math.atan2(-260 - 1180, -2000 + 1960);
const ORDER = (w: Stage, i: number) => act(w).beacons[i]!.mouth.clone();

/** Astrid keeps station on the port side, or takes her leave and dives home. */
function beside(w: Stage, dt: number, leaves = false): void {
  const { astrid } = act(w), s = w.ride?.state;
  if (!astrid || !s || !astrid.dragon.object.visible && leaves) return;
  const h = s.heading, going = new THREE.Vector3(s.air.x + s.wind.x, s.air.y + s.wind.y, s.air.z + s.wind.z), sway = Math.sin(w.time * 0.7);
  if (leaves) {
    astrid.update({ at: astrid.at.clone().add(new THREE.Vector3(Math.cos(h) * 60 - Math.sin(h) * 20, -46, -Math.sin(h) * 60 - Math.cos(h) * 20)), going: new THREE.Vector3(Math.cos(h) * 20, -12, -Math.sin(h) * 20), fast: 46, grip: 20 }, w.time, dt);
    if (astrid.at.distanceTo(w.hero.position) > 420) astrid.dragon.hide();
    return;
  }
  const side = 17 + 2.5 * sway;
  astrid.update({ at: new THREE.Vector3(s.position.x + Math.cos(h) * side + Math.sin(h) * (9 + 4 * sway), s.position.y + 2.5 + 1.6 * Math.sin(w.time * 0.9), s.position.z - Math.sin(h) * side + Math.cos(h) * (9 + 4 * sway)), going, fast: 90, grip: 60 }, w.time, dt);
}

/** A small light before a face, on the side away from the camera, for talks where the sky gives none. side: 1 is their right. */
const lampOn = (face: () => THREE.Vector3, h: () => number, side: 1 | -1, strength: number, colour = LAMP) => ({ at: () => near(face(), h(), side * 1.3, 0.5, 1.5), colour, strength });

/** Kael and Astrid look across at each other. */
function across(w: Stage, on = true): void {
  const mine = w.parts.rider, hers = act(w).astrid?.rider;
  if (mine) mine.glance = on ? hers?.face : undefined;
  if (hers) hers.glance = on ? mine?.face : undefined;
}
const onKael = (w: Stage, side: 1 | -1 = -1, fov = 30) => inSaddle(() => w.parts.vael.object.position, () => w.ride!.flyer.drawn.heading, () => w.parts.rider!.face, side, fov, 0.45, 0.16, 2.5, () => w.parts.vael.object.quaternion); // Vael's horns reach back to Kael's face
/** The same from above the horns, for when Vael climbs or beats their wings hard. */
const overHorns = (w: Stage, fov = 32) => inSaddle(() => w.parts.vael.object.position, () => w.ride!.flyer.drawn.heading, () => w.parts.rider!.face, -1, fov, 2, 0.7, 1.5, () => w.parts.vael.object.quaternion);
const onAstrid = (w: Stage, fov = 32) => {
  const astrid = act(w).astrid!;
  return inSaddle(() => astrid.at, () => astrid.attitude.heading, () => astrid.rider!.face, 1, fov, 1.25, 0.16, 2.5, () => astrid.dragon.object.quaternion);
};

/** Soren at the edge of the court, for those who hear him from afar: what he sees, and himself. */
const COURT = FLOOR.at(-5, 0, 14);
const onSoren = (w: Stage, sees: THREE.Vector3, side = 0.55, colour?: THREE.Color): Picture | undefined => {
  const soren = act(w).post(COURT, sees, colour);
  return soren && closeUp(soren, side, 1.7, { fov: 28 });
};

/** Kael looks down at Vael's head, as one does at somebody whom one carries on a talk with. */
function toVael(w: Stage, on = true): void {
  const mine = w.parts.rider, head = w.parts.vael.object.getObjectByName('head');
  if (mine) mine.glance = on && head ? head.getWorldPosition(new THREE.Vector3()) : undefined;
}

/** The nearest thick cloud before Vael. Looked for now and then. */
function cloudAhead(w: Stage): THREE.Vector3 {
  const s = act(w), { position: p, heading: h } = w.ride!.state;
  if (s.found && s.found.in > w.time && s.found.at.distanceTo(p as THREE.Vector3) > 40) return s.found.at;
  let best = new THREE.Vector3(EYE.x, 2200, EYE.z), worth = 0;
  for (let i = 0; i < 160; i++) {
    const a = h + ((i % 16) / 15 - 0.5) * 2, far = 160 + Math.floor(i / 16) * 110, x = p.x + Math.sin(a) * far, y = Math.max(p.y, 2050), z = p.z + Math.cos(a) * far;
    const value = w.parts.clouds.thicknessAt({ x, y, z }) / (1 + far / 500);
    if (value > worth) [best, worth] = [new THREE.Vector3(x, y, z), value];
  }
  s.found = { at: best, in: w.time + 3 };
  return best;
}

/** From the south into the ring of beacons, past the great tower and round to the western one: the way that the first drake leads. */
const CHASE = [[-1130, 2260, -2110], [-1330, 2190, -2330], [-1450, 2320, -2560], [-1560, 2290, -2870], [-1750, 2300, -2810]].map(([x, y, z]) => new THREE.Vector3(x, y, z));

const a4_beacon_1: Scene<Stage> = {
  place: 'hud.altitude_crown', objective: 'story.objectives.a4_beacon_1', next: 'a4_beacon_2', begin, failed: beaten, update: lift,
  steps: [
    FETCH,
    {
      // A chase: it knows the storm, and leads
      from: () => undefined,
      enter(w) {
        const s = enterStorm(w, 0), at = new THREE.Vector3(-960, 2190, -2085), h = heading(at, CHASE[0]!);
        s.ride(at, h, [], 0.35);
        s.strikes = 1.9;
        const { mouth } = s.beacons[WEST]!;
        s.skirmish.raise({ x: mouth.x, y: mouth.y + 20, z: mouth.z }, 1, { course: CHASE, tough: 1.25, at: { at: at.clone().add(new THREE.Vector3(Math.sin(h) * 74, 7, Math.cos(h) * 74)), heading: h } });
      },
      // Named once it stands before their eyes, and not one of the others
      update(w, dt) { const s = act(w), before = s.held; s.held = w.near(ORDER(w, WEST), 620) ? s.held + dt : s.held; if (!before && s.held) w.say(lines('a4_beacon_1', 1, 1)); },
      hint: (w) => (act(w).skirmish.fight!.storm.here > 0.12 && act(w).skirmish.fight!.storm.charge < 0.9 ? SIPHON : { text: 'tutorial.flap', keys: KEYS.beat }),
      until: (w) => w.near(ORDER(w, WEST), 210) || act(w).skirmish.left === 0 || !act(w).skirmish.fight!.rivals.some((r) => r.mind!.plan === 'lead'),
    },
    {
      from(w) {
        const s = enterStorm(w, 0), { mouth } = s.beacons[WEST]!;
        const at = mouth.clone().add(new THREE.Vector3(170, 20, 170));
        s.ride(at, heading(at, mouth), [], 0.6);
        s.skirmish.raise({ x: mouth.x, y: mouth.y + 20, z: mouth.z }, 1, { tough: 1.25 });
      },
      say: lines('a4_beacon_1', 2, 2),
      hint: (w) => fightHint(w),
      until: (w) => act(w).skirmish.left === 0,
    },
    ...lightUp(WEST, 2.2, ['dialogue.barks.beacon_sight.02_kael']),
    {
      say: lines('a4_beacon_1', 3, 3),
      goal: (w) => ORDER(w, WEST),
      hint: () => ({ text: 'hud.beacon_ignite', keys: [KEYS.breath[0]] }),
      update: (w, dt) => { act(w).thaw(WEST, 2.2, dt); },
      until: (w) => act(w).beacons[WEST]!.lit,
    },
    {
      // The pillar first. Then whoever has waited longest for it
      enter: (w) => act(w).film({ ...ignition(w, WEST, 4.8), out: 0 }),
      update(w, dt, t) {
        if (t < 4.7 || t - dt >= 4.7) return;
        const picture = onSoren(w, act(w).beacons[WEST]!.mouth);
        w.say(lines('a4_beacon_1', 4));
        act(w).film(picture ? filmed(picture, 60, circling(w, WEST)) : ignition(w, WEST, 6));
      },
      until: (w, t) => t > 5.5 && quiet(w),
    },
  ],
};

/** What the player should think of next in a fight. */
function fightHint(w: Stage): Hint | undefined {
  const { fight, notice } = act(w).skirmish, { storm } = fight!;
  if (notice.incoming) return GUST;
  if (storm.charge > 0.44) return BREATH;
  return storm.here > 0.1 ? SIPHON : undefined;
}

/** Where Astrid keeps watch: above the great arch. */
const ROUNDS = new THREE.Vector3(800, 1270, -240);

const a4_beacon_2: Scene<Stage> = {
  place: 'hud.altitude_crown', objective: 'story.objectives.a4_beacon_2', next: 'a4_beacon_3', begin, failed: beaten, update: lift,
  end: (w) => { act(w).spire?.dispose(); act(w).spire = undefined; w.hero.still = undefined; },
  steps: [
    FETCH,
    {
      // The road of light, and lightning that falls across it in a rhythm
      from: () => undefined,
      say: lines('a4_beacon_2', 1, 1),
      enter(w) {
        const s = enterStorm(w, 1), [road] = s.jets, from = new THREE.Vector3(...road!.from), to = new THREE.Vector3(...road!.to), h = heading(from, to);
        s.ride(from.clone().lerp(to, 0.06), h, s.jets, 0.3);
        s.gale = 0.7;
        s.beatAt = 2.2;
      },
      update(w, _, t) {
        const s = act(w), { position: p, air, wind } = w.ride!.state;
        if (t < s.beatAt) return;
        s.beatAt = t + 2.5;
        // Where Vael will be, and a little to one side, so that staying on course means coming close
        const side = Math.sin(t * 2.3) * 15, soon = 1.75, v = { x: air.x + wind.x, y: air.y + wind.y, z: air.z + wind.z }, l = Math.max(Math.hypot(v.x, v.z), 1);
        s.mark(new THREE.Vector3(p.x + v.x * soon + (v.z / l) * side, p.y + v.y * soon + 4, p.z + v.z * soon - (v.x / l) * side), soon);
      },
      goal: (w) => w.storm && ORDER(w, NORTH),
      hint: (w) => (act(w).skirmish.fight!.storm.charge < 0.95 ? SIPHON : undefined),
      until: (w) => w.near(ORDER(w, NORTH), 520),
    },
    {
      from(w) {
        const s = enterStorm(w, 1), { mouth } = s.beacons[NORTH]!, [road] = s.jets, h = heading(new THREE.Vector3(...road!.from), mouth);
        s.ride(mouth.clone().sub(new THREE.Vector3(Math.sin(h) * 430, -20, Math.cos(h) * 430)), h, s.jets, 0.6);
      },
      say: lines('a4_beacon_2', 2, 2),
      enter(w) {
        const s = act(w), { mouth } = s.beacons[NORTH]!, { heading: h, position: p } = w.ride!.state;
        // Out of the cloud on both sides
        s.skirmish.raise({ x: mouth.x, y: mouth.y + 25, z: mouth.z }, 1, { at: { at: new THREE.Vector3(p.x + Math.cos(h) * 150 + Math.sin(h) * 130, p.y + 40, p.z - Math.sin(h) * 150 + Math.cos(h) * 130), heading: h } });
        s.skirmish.raise({ x: mouth.x, y: mouth.y + 5, z: mouth.z }, 1, { at: { at: new THREE.Vector3(p.x - Math.cos(h) * 150 + Math.sin(h) * 130, p.y - 10, p.z + Math.sin(h) * 150 + Math.cos(h) * 130), heading: h } });
      },
      hint: (w) => fightHint(w),
      until: (w) => act(w).skirmish.left === 0,
    },
    {
      // Too thick for fire. Kael has to go
      goal: (w) => ORDER(w, NORTH),
      hint: (w) => (w.near(ORDER(w, NORTH), 110) ? VAULT : undefined),
      until: (w) => w.near(ORDER(w, NORTH), 110) && !!w.pressed?.vaulted,
    },
    {
      enter: (w) => leapOff(w),
      update(w, dt) { onSpire(w, dt); },
      until: (w) => act(w).spire!.landed,
    },
    {
      from(w) {
        const s = enterStorm(w, 1), { mouth, open } = s.beacons[NORTH]!;
        s.ride(mouth.clone().add(new THREE.Vector3(Math.sin(open) * 40, 10, Math.cos(open) * 40)), open + Math.PI, []);
        leapOff(w);
      },
      goal: (w) => { const l = act(w).spire!.next(); return l && l.at.clone().setY(l.at.y + 2.4); },
      hint: (w) => { const l = act(w).spire!.next(); return l && w.near(l.at, 4.2) && written('tutorial.clear_ice') ? STRIKE : l && w.near(l.at, 4.2) ? { ...STRIKE, text: 'ui.controls.torch' } : undefined; },
      update(w, dt) { onSpire(w, dt); },
      until: (w) => act(w).spire!.left === 0,
    },
    {
      // Vael comes round to the broken wall and hangs there on beating wings, throat over the hearth
      say: lines('a4_beacon_2', 3, 3),
      enter(w) {
        act(w).spire!.stand();
        w.hero.still = 'idle';
        audio.vael('roar', act(w).lone.at);
        act(w).film({ seconds: 60, fov: 64, pose: (t, eye, at) => hearthSide(w, eye, at, t, 0) });
      },
      update(w, dt, t) { onSpire(w, dt, true, t); },
      until: (_, t) => t > 6.2,
    },
    {
      // Fire
      enter(w) {
        const s = act(w);
        s.ignite(NORTH);
        w.hero.still = 'stagger';
        s.film({ seconds: 1.7, fov: 70, pose: (t, eye, at) => hearthSide(w, eye, at, 6 + t, 0.5 * smootherstep(t, 0.05, 1.5)) });
      },
      update(w, dt, t) {
        const s = act(w), { mouth } = s.beacons[NORTH]!, { astrid } = s;
        // And who sees it from below: Astrid, on her rounds above the arches
        if (astrid && t > 5.6 && t - dt <= 5.6) {
          astrid.put(ROUNDS, heading(ROUNDS, mouth), 24);
          s.lamp = lampOn(() => astrid.rider!.face, () => astrid.attitude.heading, -1, 1.3);
          if (astrid.rider) astrid.rider.glance = mouth.clone().setY(mouth.y + 120);
          s.film(filmed(onAstrid(w, 30), 60));
        }
        if (t > 5.6 && t - dt <= 5.6) w.say(lines('a4_beacon_2', 4));
        if (astrid && t > 5.6) astrid.update({ at: astrid.at, going: new THREE.Vector3().subVectors(mouth, ROUNDS).setY(0).setLength(24), fast: 40, grip: 20 }, w.time, dt);
        if (t > 1.2) w.hero.still = 'idle';
        onSpire(w, dt, t < 1.4, 9);
        // Then from far outside: the pillar, the hole that it tears, and the road that leaps from it
        if (t > 1.7 && !s.filming && t < 3) s.film({
          seconds: 8.2, fov: 58,
          pose(u, eye, at) {
            const a = heading(mouth, ORDER(w, SUMMIT)) + 2.3 - u * 0.05, r = 300 + u * 16;
            eye.set(mouth.x + Math.sin(a) * r, mouth.y + 22 + u * 5, mouth.z + Math.cos(a) * r);
            at.set(mouth.x, mouth.y + 84, mouth.z);
          },
        });
      },
      until: (w, t) => t > 7 && quiet(w),
    },
    {
      // Over the edge, and into the saddle
      goal: (w) => act(w).spire!.landing.setY(act(w).beacons[NORTH]!.floor.y + 1.5),
      hint: () => CALL,
      enter(w) { w.hero.still = undefined; act(w).astrid?.dragon.hide(); act(w).lamp = undefined; act(w).cut(); },
      update(w, dt) { onSpire(w, dt); },
      until: (w) => w.feet.use || !w.hero.walker.grounded && w.hero.walker.airborne > 0.5,
    },
    {
      enter(w) { audio.vael('joy', act(w).lone.at); act(w).dark = true; },
      update(w, dt) { onSpire(w, dt); },
      until: (w) => w.dim >= 1,
    },
  ],
};

/** Over Kael's shoulder: the hearth to the left, and before the opening Vael, whose fire crosses the picture. up: 0 looks across, 1 up the pillar. */
function hearthSide(w: Stage, eye: THREE.Vector3, at: THREE.Vector3, t: number, up: number): void {
  const { mouth, floor, open, size } = act(w).beacons[NORTH]!, a = open - 1.3 + t * 0.008, r = 13.5 * size;
  eye.set(floor.x + Math.sin(a) * r, floor.y + 1.2 + t * 0.04, floor.z + Math.cos(a) * r);
  at.set(mouth.x + Math.sin(open + 0.12) * 20 * size * (1 - up), lerp(floor.y + 6.5, mouth.y + 34, up), mouth.z + Math.cos(open + 0.12) * 20 * size * (1 - up));
}

function leapOff(w: Stage): void {
  const s = act(w), { state } = w.ride!, from = new THREE.Vector3(state.position.x, state.position.y + 1.5, state.position.z);
  s.skirmish.leave();
  w.letGo();
  s.lone.put(from, state.heading, state.airspeed);
  w.parts.rider!.object.visible = false;
  s.spire?.dispose();
  s.spire = new Spire(w, s.beacons[NORTH]!);
  s.beacons[NORTH]!.ice.value = 1;
  s.spire.vault(from);
  s.strikes = 2.1;
  w.hud.tell('hud.vault_prompt');
}

/** One step of Kael on the spire and Vael round it. comes: Vael hovers at the broken wall, and after some seconds breathes. */
function onSpire(w: Stage, dt: number, comes = false, t = 0): void {
  const s = act(w), spire = s.spire!;
  spire.update(dt, w.time);
  s.lone.update(comes ? spire.hover(w.time) : spire.round(w.time), w.time, dt);
  if (comes && t > 3.6) s.lone.dragon.act('blow');
  s.breath(comes && t > 3.6 && t < 10 ? s.beacons[NORTH]!.mouth : undefined, dt);
}

/** When Soren spoke of the eye, and when it was shown. */
let warned = 0, shown = 0;
/** What the lightning of the eye throws on a face so far away. */
const COLD = new THREE.Color(0.55, 0.7, 1);

const a4_beacon_3: Scene<Stage> = {
  place: 'hud.altitude_crown', objective: 'story.objectives.a4_beacon_3', next: 'a4_apex', begin, failed: beaten, update: lift,
  steps: [
    FETCH,
    {
      from: () => undefined,
      say: lines('a4_beacon_3', 1, 1),
      enter(w) {
        const s = enterStorm(w, 2, 'last_fight'), road = s.jets[1]!, from = new THREE.Vector3(...road.from), to = new THREE.Vector3(...road.to);
        s.ride(from.clone().lerp(to, 0.1), heading(from, to), s.jets, 0.4);
        s.breeze = downdrafts(w);
      },
      update(w) { sinking(w); },
      goal: (w) => w.storm && ORDER(w, SUMMIT),
      until: (w) => w.near(ORDER(w, SUMMIT), 330),
    },
    {
      // Two of them hold the tower. While they do, the storm freezes it over again
      from(w) {
        const s = enterStorm(w, 2, 'last_fight'), { mouth } = s.beacons[SUMMIT]!, at = mouth.clone().add(new THREE.Vector3(230, 20, -200));
        s.ride(at, heading(at, mouth), s.jets, 0.6);
        s.breeze = downdrafts(w);
      },
      say: lines('a4_beacon_3', 2, 2),
      enter(w) {
        const { mouth } = act(w).beacons[SUMMIT]!;
        act(w).skirmish.raise({ x: mouth.x, y: mouth.y + 35, z: mouth.z }, 2, { bulk: 1.18, tough: 1.55 });
      },
      update(w, dt) {
        sinking(w);
        const s = act(w), b = s.beacons[SUMMIT]!;
        s.thaw(SUMMIT, 3, dt);
        b.ice.value = Math.max(b.ice.value, 0.25);
        b.ice.value = Math.min(1, b.ice.value + dt * 0.03 * s.skirmish.left);
      },
      goal: (w) => (act(w).skirmish.left ? undefined : ORDER(w, SUMMIT)),
      hint: (w) => fightHint(w),
      until: (w) => act(w).skirmish.left === 0,
    },
    ...lightUp(SUMMIT, 3, ['dialogue.barks.beacon_sight.03_kael']),
    {
      goal: (w) => ORDER(w, SUMMIT),
      hint: () => ({ text: 'hud.beacon_ignite', keys: [KEYS.breath[0]] }),
      update: (w, dt) => { act(w).thaw(SUMMIT, 3, dt); },
      until: (w) => act(w).beacons[SUMMIT]!.lit,
    },
    {
      say: lines('a4_beacon_3', 3, 3),
      enter(w) {
        const s = act(w);
        s.breeze = undefined;
        s.film({ ...ignition(w, SUMMIT, 6), out: 0 });
        s.openEye();
        warned = shown = 0;
        audio.play('ignis_roar', EYE);
      },
      update(w, dt, t) {
        const s = act(w);
        if (t > 6 && t - dt <= 6) return s.film(filmed(overHorns(w, 29), 60, (pilot) => { pilot.beat = 0; }));
        // Then somebody who sees more of it from where he stands
        if (t > 9 && !warned && quiet(w)) {
          warned = t;
          const picture = onSoren(w, EYE.clone().setY(2500), -0.55, COLD);
          w.say(lines('a4_beacon_3', 4));
          if (picture) s.film(filmed(picture, 60, circling(w, SUMMIT, 170, 60)));
        }
        if (warned && t > warned + 1 && !shown && quiet(w)) {
          shown = t;
          s.film({
            // All three pillars, and the eye opening above them
            seconds: 60, fov: 64, fly: circling(w, SUMMIT, 170, 60),
            pose(u, eye, at) {
              const a = 0.45 + u * 0.03;
              eye.set(EYE.x + Math.sin(a) * 1050, 2420 + u * 12, EYE.z + Math.cos(a) * 1050);
              at.set(EYE.x, 2440 + u * 26, EYE.z);
            },
          });
        }
      },
      until: (_, t) => !!shown && t > shown + 5.5,
    },
  ],
};

/** Shafts of falling air that wander round the summit. */
function downdrafts(w: Stage): NonNullable<StormStage['breeze']> {
  const { mouth } = act(w).beacons[SUMMIT]!;
  return (p, air) => {
    for (let k = 0; k < 3; k++) {
      const a = w.time * 0.11 + k * 2.1, x = mouth.x + Math.sin(a) * (190 + 60 * k), z = mouth.z + Math.cos(a) * (190 + 60 * k), d = Math.hypot(p.x - x, p.z - z);
      if (d < 95) { air.wind.y -= 17 * (1 - (d / 95) ** 2); act(w).sinking = w.time; }
    }
  };
}
function sinking(w: Stage): void {
  const s = act(w);
  if (w.time - s.sinking > 0.2 || w.time - s.warned < 9) return;
  s.warned = w.time;
  w.hud.tell('hud.downdraft_warning');
}


// ---------------------------------------------------------------- the eye of the storm

/** Where each beacon's fire bends over into the heart of the storm. */
const streams = (w: Stage) => act(w).beacons.map((b) => {
  const way = EYE.clone().sub(b.mouth).setY(0).normalize();
  return { from: [b.mouth.x + way.x * 20, b.mouth.y + 130, b.mouth.z + way.z * 20] as const, to: [EYE.x, EYE.y + 60, EYE.z] as const, radius: 1, speed: 0 };
});

const a4_apex: Scene<Stage> = {
  place: 'hud.altitude_crown', objective: 'story.objectives.a4_apex', next: 'a4_ignis', begin, update: lift,
  end: (w) => { act(w).pace = 1; },
  steps: [
    FETCH,
    {
      from: () => undefined,
      say: lines('a4_apex', 1, 1),
      enter(w) {
        const s = enterStorm(w, 3, 'last_fight'), at = new THREE.Vector3(EYE.x + 230, EYE.y - 60, EYE.z + 620);
        s.ride(at, heading(at, EYE), [], 0.3);
        s.gale = 0.35;
        s.strikes = 1.5;
        s.heart = true;
        s.roads.show(streams(w));
        void s.callTyrant();
      },
      goal: () => EYE,
      until: (w) => w.near(EYE, 95),
    },
    {
      // Kael must ask for it: then nothing holds it back any more
      say: lines('a4_apex', 2, 2),
      goal: () => EYE,
      hint: () => SIPHON,
      update(w, dt) { act(w).held = w.siphon && w.near(EYE, 170) ? act(w).held + dt : 0; },
      until: (w) => act(w).held > 0.8,
    },
    {
      enter(w) {
        const s = act(w), { position: p } = w.ride!.state, from = Math.atan2(p.x - EYE.x, p.z - EYE.z);
        s.drinks = true;
        s.film({
          seconds: 11.5, in: 1, fov: 50,
          fly(pilot, t) {
            // Slow rounds about the heart, and then wings wide and still
            const a = from + 0.5 + t * 0.12;
            flyTo(pilot, w.ride!.state, { x: EYE.x + Math.sin(a) * 34, y: EYE.y + 14 + t * 3, z: EYE.z + Math.cos(a) * 34 }, 0.5);
          },
          pose(t, eye, at) {
            const { position: q, heading: h } = w.ride!.state, a = h + 0.75 + t * 0.13, r = lerp(21, 17, smootherstep(t, 0, 5)) + 19 * smootherstep(t, 6.4, 7.6);
            eye.set(q.x + Math.sin(a) * r, q.y - 4.6 - 1.5 * smootherstep(t, 6.4, 8), q.z + Math.cos(a) * r);
            at.set(q.x, q.y + 1.4, q.z);
          },
        });
      },
      update(w, dt, t) {
        const s = act(w), { vael } = w.parts, p = w.hero.position;
        s.pace = lerp(1, 0.42, smootherstep(t, 0.3, 2)) + 0.58 * smootherstep(t, 9.5, 11);
        vael.change('tier_2_soarer', 'tier_3_storm_apex', smootherstep(t, 1.6, 6.8));
        s.skirmish.ember = lerp(0.12, 1.5, smootherstep(t, 0.5, 6.8)) - 1.05 * smootherstep(t, 7.4, 11);
        // One stroke after another out of the walls, faster and faster
        if ((s.beatAt -= dt) < 0 && t < 6.8) { s.beatAt = lerp(1.1, 0.32, t / 6.8); s.skirmish.bolt({ x: p.x, y: p.y + 1.5, z: p.z }, 1); s.skirmish.surge(12); }
        if (t >= 6.9 && t - dt < 6.9) {
          vael.become('tier_3_storm_apex');
          s.skirmish.burst(p);
          s.heart = false;
          s.roads.show([]);
          w.hud.tell('ui.roost.grown_title');
          audio.vael('roar', p);
          for (const k of [0, 1, 2, 3]) s.thunder(new THREE.Vector3(EYE.x + Math.sin(k * 1.6) * 900, EYE.y - 200, EYE.z + Math.cos(k * 1.6) * 900));
        }
      },
      until: (_, t) => t > 11.5,
    },
    {
      say: lines('a4_apex', 3, 3),
      enter(w) {
        const s = act(w);
        s.drinks = false;
        s.pace = 1;
        s.skirmish.fight!.storm.charge = 1;
        // Along Vael, from the glowing throat back to Kael
        s.film({
          seconds: 60, fov: 36, fly: (pilot) => flyTo(pilot, w.ride!.state, { x: EYE.x, y: EYE.y + 30, z: EYE.z + 600 }, 0),
          pose(t, eye, at) {
            const { position: p } = w.parts.vael.object, h = w.ride!.state.heading, on = smootherstep(t, 0.6, 4.4), { face } = w.parts.rider!;
            eye.copy(near(p, h, 8, -0.6, 8.5)).lerp(near(face, h, 1.9, 1, 2.4), on);
            at.copy(near(p, h, 0, 0.9, 2.2)).lerp(face, on);
          },
        });
      },
      until: (w, t) => t > 4.6 && quiet(w) && !!act(w).tyrant,
    },
    {
      // The wall glows from within, bulges, and lets it through
      say: lines('a4_apex', 4),
      enter(w) {
        const s = act(w), { position: p, heading: h } = w.ride!.state, a = h + 0.25, out = new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), wall = new THREE.Vector3(p.x, p.y - 20, p.z).addScaledVector(out, 560);
        s.tyrant!.put(wall, a + Math.PI, 40);
        s.tyrant!.act();
        s.tyrant!.dragon.object.visible = false;
        s.stagePlace = wall;
        audio.play('ignis_roar', wall);
        s.film({
          seconds: 11, in: 0.9, fov: 46, fly: (pilot) => flyTo(pilot, w.ride!.state, wall, 0.2),
          pose(t, eye, at) {
            // Then its face: crown and scars against the lightning behind it, while it roars
            if (t > 4.9 && t < 8.2) return onMaw(w, eye, at, 15 - (t - 4.9) * 0.7, 6.5, -2.6);
            const { position: q } = w.ride!.state, side = a + Math.PI / 2;
            eye.set(q.x - out.x * 19 + Math.sin(side) * 6, q.y + 3.6 - t * 0.25, q.z - out.z * 19 + Math.cos(side) * 6);
            at.copy(t < 2.6 ? wall : s.tyrant!.puppet.at).lerp(wall, clamp(3.4 - t, 0, 1));
          },
        });
      },
      update(w, dt, t) {
        const s = act(w), tyrant = s.tyrant!, wall = s.stagePlace!, p = w.hero.position;
        if (t < 2.6 && (s.beatAt -= dt) < 0) { s.beatAt = 0.55; s.thunder(new THREE.Vector3(wall.x + (Math.random() - 0.5) * 160, wall.y - 60, wall.z + (Math.random() - 0.5) * 160)); }
        if (t > 1.7) tyrant.dragon.object.visible = true;
        tyrant.heat = Math.max(tyrant.heat, 0.9);
        const near = new THREE.Vector3().subVectors(wall, p).normalize();
        if (t > 1.7) tyrant.perform({ at: p.clone().addScaledVector(near, 50).add(new THREE.Vector3(0, 14, 0)), face: heading(tyrant.puppet.at, p), fast: 74, grip: 30 }, w.time, dt);
        if (t > 4.6 && t < 8 && (s.beatAt -= dt) < 0) { s.beatAt = 0.42; const { x, y, z } = tyrant.puppet.at; s.thunder(new THREE.Vector3(x + near.x * 330 + (Math.random() - 0.5) * 260, y - 130, z + near.z * 330 + (Math.random() - 0.5) * 260)); }
        if (t > 5.6 && t - dt <= 5.6) { tyrant.dragon.act('bellow'); audio.play('ignis_roar', tyrant.puppet.at); }
        if (t > 5.7 && t < 7.4) s.skirmish.flames.gather(tyrant, tyrant.who.mouth, tyrant.who.aim, tyrant.puppet.going, 1, dt, 3);
      },
      until: (w, t) => t > 11 && quiet(w),
    },
  ],
};

// ---------------------------------------------------------------- Ignis-Maw

const curve = (points: readonly (readonly [number, number, number])[]) => points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
/** Round the Lumen Arches and through both of them, clear of rock for a body 30 m wide: found with a sweep against the world. */
const THROUGH_ARCHES = curve([[773, 1195, -1182], [670, 1165, -900], [585, 1140, -670], [680, 1085, -520], [868, 1046, -430], [900, 1040, -220], [918, 1036, -20], [1010, 1060, 220], [1330, 1110, 260], [1605, 1213, -142], [1560, 1250, -700], [1260, 1290, -1180], [960, 1250, -1330]]);
/** Up the sea canyon, from side to side between the stacks, and back over open water. */
const OVER_SEA = curve([[0, 22, 2350], [28, 20, 2100], [-26, 20, 1850], [24, 20, 1600], [-24, 20, 1350], [14, 20, 1100], [0, 22, 820], [-60, 26, 560], [-420, 30, 420], [-760, 30, 700], [-760, 28, 1300], [-740, 28, 1900], [-480, 28, 2450], [-160, 26, 2560]]);
/** Shares of each way where it has run into something and must catch itself: after each arch, and in the canyon and after it. */
const ARCH_TIRES = [0.085, 0.36, 0.7], SEA_TIRES = [0.2, 0.42, 0.75];
const ARCH_STORM = { height: 11, haze: 2, cover: 0.8, low: 0, veil: 0.42, storm: 0.8, mist: 0.0002, swell: 0.9, key: -0.55, tempest: 1 };
const SEA_STORM = { height: 6, haze: 2.4, cover: 0.86, low: 0.8, veil: 0.55, storm: 0.9, mist: 0.0002, swell: 1, key: -0.8, tempest: 1 };

/** The tyrant flees along a way that is clear of rock, and Vael is right behind it. */
function follow(w: Stage, course: readonly THREE.Vector3[], from: number, tires: readonly number[]): void {
  const s = act(w), tyrant = s.tyrant!;
  tyrant.flee(course, from, tires);
  const it = tyrant.ahead(0), behind = tyrant.ahead(-72), h = heading(behind, it);
  tyrant.put(it, h, 50);
  tyrant.flee(course, from, tires);
  s.ride(behind.setY(behind.y + 9), h, [], 0.8);
}

/** Vael and the tyrant face each other for a phase of the battle. */
function battle(w: Stage, phase: 1 | 2 | 3): void {
  const s = enterStorm(w, 3, 'last_fight'), tyrant = s.tyrant!;
  w.parts.vael.become('tier_3_storm_apex');
  s.skirmish.ember = 0.4;
  s.phase = phase;
  tyrant.calm = 0;
  tyrant.dragon.object.visible = true;
  tyrant.who.least = [0.66, 0.33, 0.1][phase - 1]!;
  if (phase === 1) {
    s.narrowEye();
    const at = new THREE.Vector3(EYE.x, EYE.y, EYE.z + 60);
    s.ride(at, Math.PI, [], 1);
    s.gale = 0.6;
    tyrant.put(new THREE.Vector3(EYE.x + 10, EYE.y + 14, EYE.z - 80), 0);
  } else if (phase === 2) {
    w.set(ARCH_STORM, 2.4, 'last_fight');
    s.carries = false;
    follow(w, THROUGH_ARCHES, 0.985, ARCH_TIRES);
    s.gale = 0.3;
  } else {
    w.set(SEA_STORM, 2.7, 'last_fight');
    s.carries = false;
    follow(w, OVER_SEA, 0.995, SEA_TIRES);
    s.gale = 0.25;
  }
  const fight = s.skirmish.fight!;
  tyrant.enter(fight, [1, 0.66, 0.33][phase - 1]!);
  // The eye stays with it from the start
  fight.target = tyrant.who;
  fight.locked = true;
  s.beatAt = 5;
}

/** Lightning that Vael can catch, every few seconds, a little ahead and to the side. */
function lightning(w: Stage, dt: number, every: number): void {
  const s = act(w);
  if ((s.beatAt -= dt) > 0) return;
  s.beatAt = every;
  const { position: p, air, wind } = w.ride!.state, v = new THREE.Vector3(air.x + wind.x, air.y + wind.y, air.z + wind.z), soon = 1.8, side = Math.sin(w.time * 1.7) * 14, l = Math.max(Math.hypot(v.x, v.z), 1);
  s.mark(new THREE.Vector3(p.x + v.x * soon + (v.z / l) * side, Math.max(p.y + v.y * soon + 3, 12), p.z + v.z * soon - (v.x / l) * side), soon);
}
const tyrantHint = (w: Stage): Hint | undefined => {
  const { skirmish, tyrant } = act(w), { storm } = skirmish.fight!;
  // Rolling cuts through its wind and under its tail as well
  if (skirmish.notice.incoming || (tyrant!.threat > 0 && (tyrant!.move === 'gale' || tyrant!.move === 'lash'))) return GUST;
  if (storm.charge > 0.3 && tyrant!.spent) return BREATH;
  return storm.charge < 0.5 && storm.here > 0.1 ? SIPHON : undefined;
};
const FETCH_TYRANT: Step<Stage> = { ...FETCH, until: (w) => { if (!w.fetchStorm()) return false; void act(w).callTyrant(); return !!act(w).tyrant; } };

const a4_ignis: Scene<Stage> = {
  place: 'combat.boss_ignis_maw', objective: 'story.objectives.a4_ignis', next: 'a4_dawn', begin, failed: beaten, update: lift,
  steps: [
    FETCH_TYRANT,
    {
      from: () => undefined,
      say: lines('a4_ignis', 1, 2),
      enter(w) {
        battle(w, 1);
        w.hud.title('combat.boss_phase_1', 3.5);
        // What Kael sees: the broken crown, and the scars that glow
        act(w).film({ seconds: 4.4, out: 1.3, fov: 38, fly: (pilot) => { pilot.beat = 0.4; }, pose: (t, eye, at) => onMaw(w, eye, at, 15 - t * 0.5, -7, -1.8) });
      },
      update: (w, dt) => lightning(w, dt, 6.5),
      hint: tyrantHint,
      until: (w) => act(w).tyrant!.who.vigour <= 0.661,
    },
    {
      // It has had enough of the open sky. Down it goes, through the floor of the storm
      say: lines('a4_ignis', 3, 3),
      enter(w) {
        const s = act(w), t = s.tyrant!;
        t.act();
        s.skirmish.fight!.rivals.length = 0;
        s.stagePlace = t.puppet.at.clone();
        audio.play('ignis_roar', t.puppet.at);
        s.film({
          seconds: 5, in: 0.8, fov: 58, fly: (pilot) => { flyTo(pilot, w.ride!.state, { x: t.puppet.at.x, y: t.puppet.at.y - 60, z: t.puppet.at.z }, 0.6); pilot.tuck = 1; },
          pose(_, eye, at) {
            const { position: q } = w.ride!.state, h = heading(q as THREE.Vector3, t.puppet.at);
            eye.set(q.x - Math.sin(h) * 17, q.y + 7, q.z - Math.cos(h) * 17);
            at.copy(t.puppet.at);
          },
        });
      },
      update(w, dt, t) {
        const s = act(w), tyrant = s.tyrant!, from = s.stagePlace!, h = tyrant.puppet.attitude.heading;
        if (t - dt <= 0) tyrant.dragon.act('bellow');
        tyrant.perform(t < 1 ? { at: from.clone().add(new THREE.Vector3(0, 14, 0)), fast: 30, grip: 30 } : { at: tyrant.puppet.at.clone().add(new THREE.Vector3(Math.sin(h) * 30, -70, Math.cos(h) * 30)), fast: 82, grip: 60 }, w.time, dt);
        s.dark = t > 4.3;
      },
      until: (_, t) => t > 5,
    },
    {
      from: () => undefined,
      say: lines('a4_ignis', 4, 5),
      enter(w) { battle(w, 2); w.hud.title('combat.boss_phase_2', 3.5); },
      update: (w, dt) => lightning(w, dt, 7),
      hint: (w) => (act(w).tyrant!.gap > 150 ? { text: 'tutorial.dive', keys: [KEYS.tuck[0]] } : tyrantHint(w)),
      until: (w) => act(w).tyrant!.who.vigour <= 0.331,
    },
    {
      enter(w) {
        const s = act(w), t = s.tyrant!;
        t.act();
        s.skirmish.fight!.rivals.length = 0;
        audio.play('ignis_pain', t.puppet.at);
        s.film({
          seconds: 4.4, in: 0.6, fov: 60, fly: (pilot) => { flyTo(pilot, w.ride!.state, { x: t.puppet.at.x, y: t.puppet.at.y - 40, z: t.puppet.at.z }, 0.6); pilot.tuck = 1; },
          pose(_, eye, at) {
            const { position: q } = w.ride!.state, h = heading(q as THREE.Vector3, t.puppet.at);
            eye.set(q.x - Math.sin(h) * 16, q.y + 6, q.z - Math.cos(h) * 16);
            at.copy(t.puppet.at);
          },
        });
      },
      update(w, dt, t) {
        const s = act(w), tyrant = s.tyrant!, h = tyrant.puppet.attitude.heading;
        tyrant.perform({ at: tyrant.puppet.at.clone().add(new THREE.Vector3(Math.sin(h) * 44, -64, Math.cos(h) * 44)), fast: 84, grip: 50 }, w.time, dt);
        s.dark = t > 3.7;
      },
      until: (_, t) => t > 4.4,
    },
    {
      from: () => undefined,
      say: lines('a4_ignis', 6, 6),
      enter(w) { battle(w, 3); w.hud.title('combat.boss_phase_3', 3.5); },
      update: (w, dt) => lightning(w, dt, 6),
      hint: (w) => (act(w).skirmish.fight!.storm.charge > 0.5 && act(w).tyrant!.who.vigour < 0.2 ? BREATH : tyrantHint(w)),
      until: (w) => act(w).tyrant!.who.vigour <= 0.101,
    },
    // Fire against fire
    clash(act, BREATH, (w) => {
      const s = act(w);
      s.skirmish.leave();
      w.dim = 1.35;
      w.letGo();
      s.strikes = 1.1;
      s.gale = 0;
      w.set({ ...SEA_STORM, height: 4, cover: 0.97, veil: 0.6, storm: 1, key: -1.7 }, 2.7, 'last_fight');
      s.closeNight();
      audio.play('ignis_pain', s.tyrant!.puppet.at);
    }),
    {
      // Nobody dies. The fire goes out of it, and what is left is an old dragon that has been in pain for a long time
      say: lines('a4_ignis', 7),
      enter(w) {
        const s = act(w), t = s.tyrant!;
        s.skirmish.leave();
        s.contest = undefined;
        s.pace = 1;
        // A cut to black on its cry, and then open water past the last stacks, with the evening light behind them both
        w.dim = 1.35;
        w.letGo();
        const way = new THREE.Vector3(Math.sin(-0.9), 0, Math.cos(-0.9)), m = s.stagePlace = new THREE.Vector3(-500, 27, 3350);
        s.stageWay = way;
        t.put(m.clone().addScaledVector(way, -46).setY(11), Math.atan2(way.x, way.z), 26);
        t.act();
        s.lone.put(m.clone().addScaledVector(way, -120).setY(30), Math.atan2(way.x, way.z), 32);
        s.acting = true;
        s.strikes = 0;
        s.gale = 0;
        // The sun stands low between the two of them
        w.set({ ...SEA_STORM, key: -0.9 }, Math.atan2(way.z, -way.x) + 0.06, 'last_fight');
        w.shift({ ...SEA_STORM, veil: 0.28, storm: 0.25, cover: 0.55, height: 5, key: -0.4, swell: 0.45, mist: 0.0002, tempest: 0 }, 9);
        s.closeNight();
        audio.play('ignis_pain', t.puppet.at);
        const side = new THREE.Vector3(-way.z, 0, way.x);
        s.film({
          seconds: 21, in: 1.6, fov: 48,
          pose(u, eye, at) {
            // From low beside them, closer and closer, until only two heads and the light between them are left. Then the eye goes with the old one
            const near = smootherstep(u, 1, 9.5), far = smootherstep(u, 14.2, 20.5);
            eye.copy(m).addScaledVector(side, lerp(66, 37, near)).addScaledVector(way, lerp(-26, -17, near) - far * 16);
            eye.y = m.y + lerp(-12, -5, near) + far * 9;
            at.copy(t.puppet.at).lerp(s.lone.at, 0.46 * (1 - far)).y += 2.5 * (1 - far);
          },
        });
      },
      update(w, dt, t) {
        const s = act(w), tyrant = s.tyrant!, m = s.stagePlace!, way = s.stageWay!;
        tyrant.calm = smootherstep(t, 0.5, 9);
        // It comes up out of the spray, turns, and hangs there. Vael hangs there too
        const turned = heading(new THREE.Vector3(), way) + Math.PI, face = m.clone().addScaledVector(way, -24).setY(m.y + 1.5 + Math.sin(w.time * 1.9) * 0.5);
        if (t < 14) tyrant.perform({ at: m.clone().setY(m.y + 3 * smootherstep(t, 0, 3) - 2.2 * smootherstep(t, 8.6, 10.5) + Math.sin(w.time * 1.3) * 0.7), face: turned, fast: 46, grip: 22 }, w.time, dt);
        else tyrant.perform({ at: tyrant.puppet.at.clone().addScaledVector(way, 60).add(new THREE.Vector3(0, 20 + (t - 14) * 1.5, 0)), going: way.clone().multiplyScalar(26), fast: 34 + (t - 14) * 2, grip: 14 }, w.time, dt);
        if (t > 8.6 && t < 13) tyrant.dragon.act('drink');
        if (t > 9 && t - dt <= 9) audio.play('ignis_calm', tyrant.puppet.at);
        if (t > 11 && t - dt <= 11) { audio.vael('chirp', s.lone.at); s.lone.dragon.act('drink'); }
        s.lone.update({ at: face, face: turned + Math.PI, fast: 42, grip: 26 }, w.time, dt);
        s.breath(undefined, dt);
        s.lone.dragon.veins = 0.75 + 0.2 * Math.sin(w.time * 1.7);
        if (t < 3) s.skirmish.flames.wake(new THREE.Vector3(tyrant.puppet.at.x, 3, tyrant.puppet.at.z), new THREE.Vector3(0, 7, 0), 2);
        s.dark = t > 20.4;
      },
      until: (_, t) => t > 21,
    },
  ],
  end: (w) => { act(w).tyrant?.dragon.hide(); act(w).acting = false; },
};

// ---------------------------------------------------------------- after the storm

/** The first morning: a low clean sun, a calm sea of cloud, and nothing left of the storm but wet stone. */
const DAWN = { height: 5.5, haze: 3.2, cover: 0.34, low: 0.7, veil: 0.03, storm: 0, mist: 0.00016, swell: 0.32, key: 0, tempest: 0 };
/** What the Storm Crown is from now on. */
export const CALM_CROWN = { height: 12, haze: 2.4, cover: 0.3, low: 0.95, veil: 0.05, storm: 0, mist: 0.0001, swell: 0.4, key: 0, tempest: 0 };
const BRIDGES = new THREE.Vector3(-1545, 318, 590), RINGS = new THREE.Vector3(1500, 1700, -1900);
/** Where Halvard and the others stand and wave. */
const RAIL = new THREE.Vector3(-1600.6, 283.8, 526.2);
/** Golden air that carries everybody home: past the village, up through the great arch, and on to the Ring. */
const HOMEWARD = [
  { from: [-1240, 30, 1230], to: [-1530, 330, 610], radius: 120, speed: 16 },
  { from: [-1480, 330, 560], to: [860, 1020, -60], radius: 200, speed: 44 },
  { from: [900, 1030, -200], to: [1490, 1690, -1560], radius: 190, speed: 34 },
] as const;

/** How hard Vael beats their wings. While Kael is in the picture from close by they glide, or a wing would sweep through it. */
const easy = (w: Stage, beat: number) => (/^(05|08|10)$|^0[12]$/.test(w.hud.talk.cue?.id ?? '') ? 0.1 : beat);
/** Kael looks out over the clouds, to the side where the light is. */
function toLight(w: Stage): void {
  const { position: p, heading: h } = w.ride!.state;
  w.parts.rider!.glance = new THREE.Vector3(p.x + Math.sin(h + 0.85) * 200, p.y + 12, p.z + Math.cos(h + 0.85) * 200);
}
const homeward = (w: Stage) => (w.hero.position.x < 700 ? new THREE.Vector3(900, 1040, -220) : RINGS);

const a4_dawn: Scene<Stage> = {
  place: 'hud.altitude_skarhold', objective: 'story.objectives.a4_dawn', next: 'a4_open_sky', begin, update: lift,
  steps: [
    FETCH,
    {
      from: () => undefined,
      say: lines('a4_dawn', 1, 3),
      enter(w) {
        const s = calm(w), at = new THREE.Vector3(-1230, 32, 1250);
        s.ride(at, heading(at, BRIDGES), HOMEWARD, 0.4);
        s.roads.show(HOMEWARD);
        w.set(DAWN, 1.9, 'title');
        void s.callAstrid();
        s.welcome(true);
        w.crowded();
        s.film({
          seconds: 8, out: 2.4, fov: 54, fly: (pilot) => flyTo(pilot, w.ride!.state, BRIDGES, 0.5),
          pose(t, eye, at) {
            // Low over quiet water, with the sun coming up behind their wings
            const { position: q, heading: h } = w.ride!.state, a = h + 2.2 - t * 0.12;
            eye.set(q.x + Math.sin(a) * 19, Math.max(q.y - 3 + t * 0.5, 4), q.z + Math.cos(a) * 19);
            at.set(q.x + Math.sin(h) * 5, q.y + 1.5, q.z + Math.cos(h) * 5);
          },
        });
      },
      update(w) {
        const s = act(w);
        if (s.held || s.filming || !w.near(RAIL, 200)) return;
        s.held = 1;
        // Those for whom it was done: over their shoulders as Vael comes, and then their faces
        s.film({
          seconds: 5.2, fov: 44, fly: (pilot) => flyTo(pilot, w.ride!.state, BRIDGES, 0.7),
          pose(t, eye, at) {
            const { position: p } = w.parts.vael.object;
            if (t < 2.7) {
              eye.set(RAIL.x - 2.6, RAIL.y + 2.3, RAIL.z - 5.6 + t * 0.12);
              at.copy(p).lerp(RAIL, 0.1);
            } else {
              eye.set(RAIL.x - 0.9 + t * 0.08, RAIL.y + 1.6, RAIL.z + 3.1);
              at.set(RAIL.x - 0.2, RAIL.y + 1.5, RAIL.z);
            }
          },
        });
      },
      goal: () => BRIDGES,
      until: (w) => w.near(BRIDGES, 90),
    },
    {
      enter(w) {
        audio.vael('joy', w.hero.position);
        act(w).astrid?.dragon.hide();
        void act(w).callSoren();
      },
      update(w, dt, t) {
        // Once the village lies behind them, Astrid comes up from below
        if (t > 6 && t - dt <= 6) {
          const s = act(w), { position: p, heading: h } = w.ride!.state;
          s.welcome(false);
          s.astrid?.put(new THREE.Vector3(p.x + Math.cos(h) * 60 - Math.sin(h) * 50, p.y - 45, p.z - Math.sin(h) * 60 - Math.cos(h) * 50), h, 44);
        }
        if (t > 6) beside(w, dt);
      },
      goal: homeward,
      until: (_, t) => t > 9.5,
    },
    aloft(lines('a4_dawn', 4, 6), { '04': (w) => onAstrid(w), '05': (w) => onKael(w), '06': (w) => onAstrid(w, 24) }, (w) => (pilot) => flyTo(pilot, w.ride!.state, homeward(w), easy(w, 1)), 2.2, {
      update(w, dt) { beside(w, dt); across(w); },
      goal: homeward,
    }),
    {
      enter: (w) => { across(w, false); act(w).astrid?.roll(1); },
      update: (w, dt) => beside(w, dt),
      goal: homeward,
      until: (w) => w.near(RINGS, 850),
    },
    // The old man who has waited for this for thirty years, on the court below the rings
    aloft(lines('a4_dawn', 7, 9), { '07': (w) => onSoren(w, RINGS), '08': (w) => overHorns(w), '09': (w) => onSoren(w, RINGS, -0.5) }, (w) => (pilot) => flyTo(pilot, w.ride!.state, RINGS, easy(w, 0.7)), 2.2, {
      enter: (w) => audio.vael('roar', w.hero.position),
      update: (w, dt) => beside(w, dt),
      goal: () => RINGS,
    }),
    {
      update: (w, dt) => beside(w, dt),
      goal: () => RINGS,
      until: (w) => w.near(RINGS, 70) || w.hero.position.z < -1960,
    },
    // Through all three rings, side by side, and out into the morning. First only Kael, and the light
    aloft(lines('a4_dawn', 10, 10), { '10': (w) => overHorns(w, 28) }, (w) => (pilot) => flyTo(pilot, w.ride!.state, { x: RINGS.x + 40, y: RINGS.y + 200, z: RINGS.z - 900 }, 0.1), 0, {
      update(w, dt) { beside(w, dt); toLight(w); },
    }),
    {
      // And from there on without us, until they are two small shapes in all that light
      say: lines('a4_dawn', 11),
      enter(w) {
        // High over the court: they come out of the rings, pass overhead, and are gone
        const stands = new THREE.Vector3(1542, 1722, -2162);
        act(w).film({
          seconds: 60, fov: 50, fly: (pilot, t) => flyTo(pilot, w.ride!.state, { x: RINGS.x + 40, y: RINGS.y + 200 + t * 8, z: RINGS.z - 900 }, 0.8),
          pose(t, eye, at) {
            const p = w.ride!.state.position;
            eye.copy(stands).y += t * 0.3;
            at.set(p.x, p.y + 1 + t * 0.5, p.z);
          },
        });
      },
      update(w, dt, t) {
        beside(w, dt);
        if (t > 3 && t - dt <= 3) audio.vael('joy', w.hero.position);
        // Nobody speaks in the dark, so it waits for the last word
        act(w).dark = t > 12.5 && quiet(w);
      },
      until: (w) => act(w).dark && w.dim >= 1,
    },
  ],
  end: (w) => { act(w).welcome(false); act(w).astrid?.dragon.hide(); toVael(w, false); },
};

/** The world after the storm: three pillars burn in a clear sky. */
function calm(w: Stage): StormStage {
  const s = enterStorm(w, 3, 'calm_flight');
  w.parts.vael.become('tier_3_storm_apex');
  s.skirmish.ember = 0.32;
  s.strikes = 0;
  s.gale = 0;
  s.carries = false;
  s.closeNight();
  return s;
}

const a4_open_sky: Scene<Stage> = {
  place: 'hud.altitude_academy', objective: 'story.objectives.a4_open_sky', next: 'a4_open_sky', begin, update: lift,
  steps: [
    FETCH,
    {
      from: () => undefined,
      enter(w) {
        const s = calm(w), at = new THREE.Vector3(1450, 1790, -1350);
        s.ride(at, heading(at, EYE), s.jets, 0.6);
        w.set({ ...DAWN, height: 9 }, 1.1, 'calm_flight');
        // Every place has its own weather again, and the crown a new one
        for (const region of w.parts.regions) if (region.mood.tempest) region.mood = CALM_CROWN;
      },
      until: (_, t) => t > 0.1,
    },
    // Nobody wants anything. Kael says so, asks, and Vael answers
    aloft(lines('a4_open_sky', 1), {
      '01': (w) => onKael(w, -1, 34),
      '02': (w) => onKael(w, -1, 22),
      '02a': (w) => {
        audio.vael('joy', w.hero.position);
        const { position } = w.parts.vael.object, { drawn } = w.ride!.flyer, head = w.parts.vael.object.getObjectByName('head')!, face = () => head.getWorldPosition(new THREE.Vector3());
        return { from: (t) => near(position, drawn.heading, t * 0.1 - 3.6, 2.4, 9.5 - t * 0.3), at: face, fov: 34 };
      },
    }, (w) => (pilot) => flyTo(pilot, w.ride!.state, EYE, easy(w, 0.5)), 2.6, {
      update(w) {
        toVael(w, w.hud.talk.cue?.id !== '01');
        if (w.hud.talk.cue?.id === '01') toLight(w);
      },
    }),
    {
      enter(w) { toVael(w, false); w.free(25); },
      // The rest belongs to the player
      until: () => false,
    },
  ],
};

export const ACT_FOUR: Readonly<Record<string, Scene<Stage>>> = { a4_maelstrom, a4_beacon_1, a4_beacon_2, a4_beacon_3, a4_apex, a4_ignis, a4_dawn, a4_open_sky };

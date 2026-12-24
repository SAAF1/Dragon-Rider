import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import { MOODS, type Mood } from '../light/moods';
import { COURT_AT } from '../world/academy';
import { STABLE } from '../world/stabled';
import type { Face } from './film';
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
export const FLOOR = new Site(COURT_AT, 0);
export const c = (x: number, y: number, z: number) => FLOOR.at(x, y, z);
export const NORTH = Math.PI;
/** Where Vael comes down. */
export const TOUCH = c(0, 0, 19);
/** Vael's middle is this high when standing. */
export const STANDS = 1.45;

/** Where everyone stands to talk. Kael faces north, Soren and Astrid south. */
export const SPOT = { kael: c(0, 0, 5.7), soren: c(0.75, 0, 3), astrid: c(-1.45, 0, 2.75), vael: c(2.5, 0, 9.9), /** Vael a few steps closer, for a hand to reach, and Soren who watches it. */ near: c(1.2, 0, 10.4), witness: c(3.1, 0, 7.1) };
export const kaelFace = (w: Stage): Face => ({ face: w.hero.figure.object.getObjectByName('head')!.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.09, -0.06)), heading: w.hero.heading });
export const vaelFace = (w: Stage): Face => ({ face: w.parts.vael.object.getObjectByName('head')!.getWorldPosition(new THREE.Vector3()), heading: w.chick.heading });

export const onCourt = (w: Stage) => {
  w.clear('world');
  w.egg.visible = false;
  w.glow = undefined;
  // Three people whose faces fill the picture leave less for scales
  w.crowded();
  w.dress();
  // The folded wings would fill every shot over the shoulder
  w.hero.glider.object.visible = false;
  w.set(HIGH_MOODS.court, 1.55, 'title');
  audio.stage = 'scout';
  const { astrid, soren } = w.troupe;
  soren.put(SPOT.soren, 0.1, 'listen');
  astrid.put(SPOT.astrid, 0.35, 'idle');
  w.troupe.stable(0, c(-7.6, 0, -3.6), 0.5);
  // Astrid's own stands out here with her. The two in the stalls make room
  STABLE.empty = true;
  w.troupe.wings[2]!.launch(new THREE.Vector3(1420, 1790, -2000), 1.2);
};
/** Kael before Soren, with Vael looking over the shoulder. */
export const together = (w: Stage) => {
  w.hero.put(SPOT.kael, NORTH);
  w.hero.still = 'idle';
  w.chick.put(SPOT.vael, NORTH + 0.12, 1);
};
/** One rides rounds before the rings, for whoever looks up. */
export const patrol = (w: Stage, time: number) => {
  const a = time * 0.16;
  w.troupe.courses[2] = { to: new THREE.Vector3(1530 + Math.sin(a) * 170, 1770 + Math.sin(a * 2.3) * 25, -2010 + Math.cos(a) * 80), pace: 27 };
};
/** Everyone looks at whoever speaks, and the speaker at whom it concerns. */
export const attend = (w: Stage) => {
  const { astrid, soren, kael, mounts } = w.troupe, { line } = w.hud, who = line?.slice(line.lastIndexOf('_') + 1), mine = kaelFace(w).face;
  const talking = who === 'astrid' ? astrid.face : who === 'kael' ? mine : soren.face;
  astrid.gaze.at = who === 'astrid' ? mine : talking;
  soren.gaze.at = who === 'soren' ? mine : talking;
  kael.at = who === 'kael' ? astrid.face : talking;
  w.chick.watch = who === 'kael' ? mine : talking;
  mounts[0]!.watch = vaelFace(w).face;
  mounts[1]!.watch = talking;
};

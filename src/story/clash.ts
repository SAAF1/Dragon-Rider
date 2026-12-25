import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import { AMBER } from '../combat/flames';
import type { Hint, Step } from './runner';
import type { Stage } from './stage';
import type { Shot, StormStage } from './stormStage';

const { clamp, lerp, smootherstep } = THREE.MathUtils;
/** Middle of the two, over open water past the last stacks, and the way from Vael to Ignis-Maw. */
const MIDDLE = new THREE.Vector3(-500, 0, 3350), WAY = new THREE.Vector3(Math.sin(-0.9), 0, Math.cos(-0.9)), SIDE = new THREE.Vector3(-WAY.z, 0, WAY.x);
/** Metres from the middle to each of them, and above the sea. */
const APART = 44, HIGH = 36;
/** Seconds until both open their mouths, and from the moment that one fire gives way until it is dark. */
const DRAWN = 4.2, OVER = 4.4;
/** How far across the fires meet, 0 at Vael and 1 at Ignis-Maw: where that begins, the least it can be, and where Ignis-Maw throws all it has left into it. */
const BEGINS = 0.3, LEAST = 0.13, RALLIES = [0.52, 0.76] as const, RALLY = 2.6;
/** Share of the way per second that Vael gains while the player holds the fire, and loses without. */
const GAINS = 0.105, LOSES = 0.13;

const v = new THREE.Vector3(), w = new THREE.Vector3(), point = new THREE.Vector3(), mouth = new THREE.Vector3(), maw = new THREE.Vector3();
const chance = (from: number, to: number) => from + Math.random() * (to - from);

/** Fire against fire. Pure numbers: who pushes whom, and when it is over. */
export class Contest {
  share = BEGINS;
  /** Rallies that have come, and seconds left of the one that is on. */
  rallied = 0;
  rally = 0;
  /** Seconds since Ignis-Maw's fire gave way. */
  since = -1;
  get won(): boolean { return this.since >= 0; }

  step(fire: boolean, dt: number): void {
    if (this.won) { this.since += dt; return; }
    this.rally = Math.max(0, this.rally - dt);
    // It cannot be lost, only held up: with their back to the wall Vael holds out
    const push = (fire ? GAINS : -LOSES) - (this.rally > 0 ? 0.17 * Math.sin((Math.PI * this.rally) / RALLY) : 0);
    this.share = clamp(this.share + push * dt, LEAST, 1);
    const next = RALLIES[this.rallied];
    if (next !== undefined && this.share >= next) { this.rallied++; this.rally = RALLY; }
    if (this.share >= 0.97) this.since = 0;
  }
}

/** Both hang over the sea and breathe at each other, until one fire goes out. */
export function clash(storm: (w: Stage) => StormStage, hold: Hint, enter: (w: Stage) => void): Step<Stage> {
  let bout = new Contest(), beat = 0, struck = 0;
  const facing = Math.atan2(WAY.x, WAY.z);
  return {
    enter(stage) {
      const s = storm(stage), t = s.tyrant!;
      bout = s.contest = new Contest();
      beat = 1.3;
      struck = 0;
      enter(stage);
      t.put(v.copy(MIDDLE).addScaledVector(WAY, APART).setY(HIGH + 4).clone(), facing + Math.PI, 4);
      t.act();
      s.lone.put(v.copy(MIDDLE).addScaledVector(WAY, -APART).setY(HIGH).clone(), facing, 4);
      s.acting = true;
      const shot: Shot = {
        seconds: 1e4, fov: 50,
        pose(u, eye, at) {
          const { share, rally, won, since } = bout;
          if (won) {
            // Close under the old one as its fire bursts, and then it is all that is left in the picture, with Vael small beyond
            const back = smootherstep(since, 0, OVER);
            shot.fov = 46;
            eye.copy(MIDDLE).addScaledVector(WAY, APART + 20 + 16 * back).addScaledVector(SIDE, 33 + 6 * back).setY(HIGH - 9 - 14 * back);
            at.copy(t.puppet.at).lerp(s.lone.at, 0.12).y += 3;
          } else if (u < DRAWN) {
            // Small under the storm, two shapes face to face
            const near = smootherstep(u, 0, DRAWN);
            shot.fov = 50;
            eye.copy(MIDDLE).addScaledVector(SIDE, lerp(96, 74, near)).setY(lerp(7, 13, near));
            at.copy(MIDDLE).setY(HIGH + 5);
          } else if (rally > 0) {
            // At Kael's back, against the wall of fire
            shot.fov = 27;
            eye.copy(s.lone.at).addScaledVector(WAY, -40).addScaledVector(SIDE, 12 + 0.6 * Math.sin(u * 2));
            eye.y += 5;
            at.copy(t.puppet.at).lerp(s.lone.at, 0.35).setY(HIGH + 4);
          } else {
            // Beside them, and along with the point where the fires meet
            const on = lerp(-APART, APART, share);
            shot.fov = 50;
            eye.copy(MIDDLE).addScaledVector(SIDE, lerp(70, 54, share)).addScaledVector(WAY, on * 0.55 - 16).setY(HIGH - 17 + 5 * share);
            at.copy(MIDDLE).addScaledVector(WAY, on * 0.4).setY(HIGH + 3);
          }
          // The air itself shakes
          const shakes = s.calmly ? 0 : u < DRAWN ? 0 : won ? 0.7 * Math.exp(-since * 1.6) : rally > 0 ? 0.13 : 0.05;
          eye.x += Math.sin(u * 47) * shakes; eye.y += Math.sin(u * 61 + 1) * shakes; eye.z += Math.sin(u * 53 + 2) * shakes;
        },
      };
      s.film(shot);
    },
    update(stage, dt, u) {
      const s = storm(stage), t = s.tyrant!, { skirmish, lone } = s, { time } = stage, pours = u > DRAWN && !bout.won, fire = pours && !!stage.pressed?.fire;
      const { share: before, rallied, won } = bout;
      if (pours || bout.won) bout.step(fire, dt);
      const { share, since } = bout, roars = pours && !bout.won;
      // Whoever is pressed gives way
      const lean = (share - BEGINS) * 9, sinks = bout.won ? smootherstep(since, 0.25, OVER) : 0;
      t.perform({ at: v.copy(MIDDLE).addScaledVector(WAY, APART + lean + sinks * 26).setY(HIGH + 4 + Math.sin(time * 1.1) - sinks * 24).clone(), face: facing + Math.PI, firm: true, fast: 30, grip: 20 }, time, dt);
      lone.update({ at: w.copy(MIDDLE).addScaledVector(WAY, -APART + lean * 0.6).setY(HIGH + Math.sin(time * 1.4 + 2) * 0.8).clone(), face: facing, firm: true, fast: 30, grip: 20 }, time, dt);
      lone.dragon.object.updateMatrixWorld(true);
      lone.dragon.socket('socket_breath_origin')!.getWorldPosition(mouth);
      maw.set(t.who.mouth.x, t.who.mouth.y, t.who.mouth.z);
      if (u - dt <= 0.5 && u > 0.5) { t.dragon.act('bellow'); audio.play('ignis_roar', t.puppet.at); }
      t.heat = bout.won ? 0.9 * (1 - smootherstep(since, 0.4, 2.4)) : Math.max(t.heat, 0.55 + 0.45 * smootherstep(u, 1, DRAWN));

      // The storm takes sides: one stroke after another goes into Vael's wings, and most of all when they are pressed
      beat -= dt;
      const called = u < DRAWN || bout.rally > 0;
      if (!bout.won && beat < 0) {
        beat = called ? 0.7 : 1.9;
        struck = 1;
        // From beyond the two, never through the camera
        skirmish.bolt({ x: lone.at.x, y: lone.at.y + 2, z: lone.at.z }, 1.2, facing + chance(0.15, 1.1));
        skirmish.surge(14);
      }
      struck *= Math.exp(-dt * 3);
      lone.dragon.veins = bout.won ? 0.6 : clamp(0.35 + 0.3 * u, 0, 1.1) + 0.6 * struck + (fire ? 0.3 : 0);
      if (fire) lone.dragon.act('blow');
      else if (!bout.won) lone.dragon.act(u < DRAWN ? 'drink' : 'gather');
      if (roars) t.dragon.act('blow');
      point.lerpVectors(mouth, maw, bout.won ? 1 : clamp(share + (s.calmly ? 0 : 0.012 * Math.sin(time * 9)), 0, 1));
      skirmish.clash({ mouth, fire, eye: stage.parts.camera.position }, { mouth: maw, who: t, gathers: !bout.won && u > 1.6 ? clamp((u - 1.6) / (DRAWN - 1.6), 0, 1) : 0, roars }, point, bout.rally > 0 ? 1 : 0.6, dt);
      // The sea under it is torn open
      if (roars && fire) for (let k = 0; k < 4; k++) skirmish.flames.wake(v.set(point.x + chance(-9, 9), 1.5, point.z + chance(-9, 9)), w.set(chance(-14, 14), chance(9, 24), chance(-14, 14)), 1);
      if (pours && u - dt <= DRAWN) audio.play('ignis_roar', t.puppet.at, { speed: 0.85 });
      if (fire && Math.floor(before * 60) !== Math.floor(share * 60) && Math.random() < 0.2) skirmish.spark(point, 8, time);
      if (bout.rallied > rallied) {
        beat = 0.4;
        audio.play('ignis_roar', t.puppet.at);
        s.thunder(v.copy(MIDDLE).addScaledVector(WAY, 420).addScaledVector(SIDE, chance(-160, 160)).setY(20).clone());
      }
      if (bout.won && !won) {
        skirmish.burst(maw);
        skirmish.flames.burst(v.copy(maw).addScaledVector(WAY, -4).clone(), { x: -WAY.x * 9, y: 5, z: -WAY.z * 9 }, 2.2);
        skirmish.flames.boom(maw, { x: WAY.x, y: 0.4, z: WAY.z });
        // The blow goes out over the water in a ring
        for (let k = 0; k < 120; k++) {
          const a = (k / 120) * Math.PI * 2, pace = chance(60, 84);
          skirmish.flames.wake(v.set(maw.x + Math.sin(a) * 6, 2, maw.z + Math.cos(a) * 6), w.set(Math.sin(a) * pace, chance(5, 16), Math.cos(a) * pace), 1);
        }
        t.dragon.hit(v.set(0, 0.35, -1).normalize(), 1);
        audio.play('ignis_pain', t.puppet.at);
        audio.play('tempest_start', maw, { speed: 0.5, gain: 2 });
        audio.vael('roar', lone.at);
        for (const k of [-1, 0, 1]) s.thunder(v.copy(MIDDLE).addScaledVector(WAY, 520).addScaledVector(SIDE, k * 330).setY(20).clone());
      }
      if (bout.won) {
        // What is left of its fire falls out of its throat
        if (since < 1.5 && Math.random() < dt * 26) skirmish.flames.burst(maw, { x: -WAY.x * 6, y: -9, z: -WAY.z * 6 }, 0.4);
        skirmish.flames.flash(maw, 9 * Math.exp(-since * 2.2), 14, AMBER);
        skirmish.flames.end(dt);
      }
      // For a breath time all but stands still
      s.pace = bout.won ? lerp(0.32, 1, smootherstep(since, 0.35, 1.6)) : 1;
      s.dark = since > OVER - 0.6;
    },
    hint: () => (bout.won ? undefined : hold),
    until: () => bout.since > OVER,
  };
}

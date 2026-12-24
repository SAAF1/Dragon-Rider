import * as THREE from 'three/webgpu';
import type { FlightState, Vec3 } from '../physics/flightModel';
import { EFFECTS } from '.';

/** Metres below the wings in which their wind stirs up what lies on the ground. */
export const WASH_REACH = 11;
/** Metres of a wingtip's way between two pieces of its trail of vapour. */
const EVERY = 1.4;
/** Pull, in multiples of the weight, at which the first vapour shows, and at which it is thickest. Level flight is 1, a steep turn 2. */
const SHOWS = 1.55, THICK = 2.7;
/** How thick the cloud must be round Vael to count as inside, and how thin to count as out again. */
const INSIDE = 0.5, OUTSIDE = 0.08;
const STRAW = [0xd8bf7a, 0x9a9448, 0xa87c42, 0xc4bd80].map((c) => new THREE.Color(c));

const a = new THREE.Vector3(), b = new THREE.Vector3(), way = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), step = new THREE.Vector3();
const off = () => (Math.random() - 0.5) * 2;
const { smoothstep } = THREE.MathUtils;

/** Dust, straw and leaves driven outwards along the ground, all round a place. strength: 0..1. */
export function dustRing(at: Vec3, strength: number, wide = 1.6): void {
  const { pool } = EFFECTS, many = Math.round(22 * strength * pool.share);
  for (let k = 0; k < many; k++) {
    const turn = ((k + Math.random()) / many) * Math.PI * 2, pace = (5 + Math.random() * 5) * (0.5 + strength * 0.5), x = Math.cos(turn), z = Math.sin(turn);
    pool.puff(a.set(at.x + x * wide, at.y + 0.15, at.z + z * wide), b.set(x * pace, 0.9 + Math.random() * 1.6, z * pace), { size: 0.5 + Math.random() * 0.45, grow: 3.8, life: 1.3 + Math.random() * 1.1, rise: 0.4, white: 0.75, cover: 0.62 * strength, drag: 2.4, carried: 0.4 });
  }
  for (let k = Math.round(60 * strength * pool.share); k > 0; k--) {
    const turn = Math.random() * 6.3, pace = 3 + Math.random() * 8, x = Math.cos(turn), z = Math.sin(turn);
    pool.chaff(a.set(at.x + x * wide * Math.random(), at.y + 0.05, at.z + z * wide * Math.random()), b.set(x * pace, 0, z * pace), { size: 0.04 + Math.random() * 0.07, life: 0.9 + Math.random() * 1.1, colour: STRAW[Math.floor(Math.random() * STRAW.length)]!, high: 0.5 + Math.random() * 1.8 * strength });
  }
}

/** What a dragon's wings do to the air that one can see: vapour torn off the tips when they pull, a hole punched into a cloud, straw blown off the ground. */
export class WingWash {
  private readonly tips = [0, 1].map(() => ({ last: new THREE.Vector3() }));
  /** What comes off each wingtip, and off the middle of each wing: where it was, the part of a piece that is still owed, metres so far. */
  private readonly lines = [0, 1, 2, 3].map((i) => ({ last: new THREE.Vector3(), owed: 0, run: i * 40, of: i * 2.3 }));
  private known = false;
  private inCloud = false;
  private torn = 0;
  /** 1 just out of a cloud, whose shreds still peel off the wings, falling to 0. */
  private clinging = 0;
  private stroke = 0;

  /** ground: height of solid ground under a place, if any lies within WASH_REACH. */
  constructor(private readonly ground: (p: Vec3) => number | undefined) {}

  update(s: FlightState, at: Vec3, tips: readonly THREE.Vector3[], dt: number): void {
    way.set(s.air.x + s.wind.x, s.air.y + s.wind.y, s.air.z + s.wind.z);
    const pace = way.length();
    if (this.known && this.tips[0]!.last.distanceTo(tips[0]!) > 20) this.known = false; // carried off somewhere else
    this.cloud(at, pace, dt);
    this.vapour(s, at, tips, pace, dt);
    this.downwash(s, at, pace);
    this.tips.forEach((t, i) => t.last.copy(tips[i]!));
    this.known = true;
  }

  private vapour(s: FlightState, at: Vec3, tips: readonly THREE.Vector3[], pace: number, dt: number): void {
    // Damp air shows it sooner
    const damp = EFFECTS.cloudAt(at) * 0.5, quick = smoothstep(pace, 15, 27), shred = this.clinging, pull = Math.max(smoothstep(s.load + damp, SHOWS, THICK), shred) * quick;
    // Pulled as hard as they can, the wings carry a veil on their backs that is gone at once. The last shreds of a cloud come off there too
    const veil = Math.max(smoothstep(s.load + damp, 2.45, 3.2) * smoothstep(pace, 24, 36), shred * quick);
    this.lines.forEach((line, i) => {
      const inner = i > 1, tip = tips[i % 2]!, strength = inner ? veil : pull;
      a.copy(tip);
      if (inner) a.lerp(at as THREE.Vector3, 0.5).setY(a.y + 0.3);
      const far = line.last.distanceTo(a);
      if (!this.known || strength < 0.03 || far < 1e-3) {
        line.owed = 0;
        line.last.copy(a);
        return;
      }
      step.copy(a).sub(line.last).divideScalar(far);
      // One piece for every so many metres, wherever in the picture's time that falls
      for (line.owed += far / EVERY; line.owed >= 1; line.owed--) {
        const back = Math.min((line.owed - 1) * EVERY, far), before = (back / far) * dt;
        b.copy(a).addScaledVector(step, -back);
        line.run += EVERY;
        EFFECTS.pool.trail(b, step, side.copy(way).multiplyScalar(inner ? 0.35 : 0.05).setY(way.y * 0.05 - 0.4), {
          long: EVERY, run: line.run, of: line.of, wide: (inner ? 0.5 : 0.17) + 0.2 * strength + shred * 0.45, grow: inner ? 2 : 4.5, life: inner ? 0.3 + shred * 0.7 : 0.6 + strength * 0.9, cover: (inner ? 0.36 : 0.5) * strength,
        }, before);
      }
      line.last.copy(a);
    });
  }

  private cloud(at: Vec3, pace: number, dt: number): void {
    const thick = EFFECTS.cloudAt(at), { inCloud } = this;
    this.torn = Math.max(0, this.torn - dt);
    this.clinging = Math.max(0, this.clinging - dt / 1.3);
    if (!this.known) { this.inCloud = thick > INSIDE; return; }
    if (inCloud ? thick > OUTSIDE : thick < INSIDE) return;
    this.inCloud = !inCloud;
    if (pace < 14 || this.torn > 0) return;
    // A second in which the ragged edge of one cloud cannot do it again and again
    this.torn = 1;
    if (inCloud) this.clinging = 1;
    const { pool } = EFFECTS, out = inCloud, hard = smoothstep(pace, 14, 50), many = Math.round((out ? 38 : 18) * pool.share);
    way.normalize();
    side.set(0, 1, 0).cross(way);
    if (side.lengthSq() < 0.01) side.set(1, 0, 0);
    up.crossVectors(way, side.normalize());
    for (let k = 0; k < many; k++) {
      const turn = ((k + Math.random()) / many) * Math.PI * 2, far = (out ? 3.4 : 5) + Math.random() * 2.5, flung = (out ? 3 + 3 * hard : 5 + 9 * hard) * (0.6 + Math.random() * 0.8);
      b.copy(side).multiplyScalar(Math.cos(turn)).addScaledVector(up, Math.sin(turn));
      a.copy(at as THREE.Vector3).addScaledVector(b, far).addScaledVector(way, off() * 1.5 - (out ? 1 : 3));
      // Whoever comes out drags it along, and only slowly leaves it behind, so that an eye right behind them flies through it
      b.multiplyScalar(flung).addScaledVector(way, (out ? 0.78 + Math.random() * 0.24 : -0.1) * pace);
      pool.puff(a, b, { soft: true, size: 1.6 + Math.random() * 1.6, grow: 3, life: 1.6 + Math.random() * 1.4, rise: 0.4, white: 1, cover: 0.55, drag: out ? 0.45 : 1.5, carried: 0.8 });
    }
    // And a tongue of it that is dragged along behind
    if (out) for (let k = 0; k < 12; k++) {
      a.copy(at as THREE.Vector3).addScaledVector(side, off() * 3).addScaledVector(up, off() * 1.5).addScaledVector(way, -3 - k * 0.8);
      pool.puff(a, b.copy(way).multiplyScalar(pace * (0.72 - k * 0.045)), { soft: true, size: 1.5 + Math.random(), grow: 3, life: 0.9 + Math.random() * 0.7, rise: 0, white: 1, cover: 0.42, drag: 1.7, carried: 0.6 });
    }
  }

  private downwash(s: FlightState, at: Vec3, pace: number): void {
    // Once in every beat, when the wings come down hardest
    const before = this.stroke, beat = this.stroke = s.beat + 0.75;
    if (!this.known || Math.floor(beat) === Math.floor(before) || s.effort < 0.15) return;
    const ground = this.ground(at);
    if (ground === undefined) return;
    const near = 1 - smoothstep(at.y - ground, 3, WASH_REACH);
    if (near > 0.08) dustRing(a.set(at.x, ground, at.z).clone(), near * Math.min(s.effort + 0.2, 1) * (1 - 0.4 * smoothstep(pace, 12, 35)), 2.5);
  }
}

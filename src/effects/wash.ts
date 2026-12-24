import * as THREE from 'three/webgpu';
import type { FlightState, Vec3 } from '../physics/flightModel';
import { EFFECTS } from '.';

/** Metres below the wings in which their wind stirs up what lies on the ground. */
export const WASH_REACH = 11;
/** Metres of a wingtip's way between two puffs of vapour. */
const EVERY = 0.6;
/** Pull, in multiples of the weight, at which the first vapour shows, and at which it is thickest. Level flight is 1, a steep turn 2. */
const SHOWS = 1.55, THICK = 2.7;
/** How thick the cloud must be round Vael to count as inside, and how thin to count as out again. */
const INSIDE = 0.5, OUTSIDE = 0.08;
const STRAW = [0xd8bf7a, 0x9a9448, 0xa87c42, 0xc4bd80].map((c) => new THREE.Color(c));

const a = new THREE.Vector3(), b = new THREE.Vector3(), way = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3();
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
  private readonly tips = [0, 1].map(() => ({ last: new THREE.Vector3(), owed: 0 }));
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
    this.vapour(s, at, tips, pace);
    this.downwash(s, at, pace);
    this.tips.forEach((t, i) => t.last.copy(tips[i]!));
    this.known = true;
  }

  private vapour(s: FlightState, at: Vec3, tips: readonly THREE.Vector3[], pace: number): void {
    // Damp air shows it sooner
    const damp = EFFECTS.cloudAt(at) * 0.5, pull = Math.max(smoothstep(s.load + damp, SHOWS, THICK), this.clinging) * smoothstep(pace, 15, 27);
    if (!this.known) return;
    const { pool } = EFFECTS;
    this.tips.forEach((t, i) => {
      const tip = tips[i]!, far = t.last.distanceTo(tip);
      t.owed = pull > 0.03 ? t.owed + far / EVERY : 0;
      // Each puff turns the way the air rolls over that tip: up on the outside, down on the inside
      side.copy(tip).sub(at as THREE.Vector3).setY(0).normalize();
      for (; t.owed >= 1; t.owed--) {
        // Shreds of a cloud are torn off all along the hand, in pieces of any size, and are dragged along a little
        const shred = this.clinging, share = 1 - Math.min((t.owed * EVERY) / Math.max(far, 1e-3), 1), roll = Math.random() * 6.3, loose = 0.1 + shred * 0.5 * Math.random();
        a.lerpVectors(t.last, tip, share).addScaledVector(side, Math.cos(roll) * loose - shred * Math.random() * 2.2).setY(a.y + Math.sin(roll) * loose);
        b.copy(side).multiplyScalar(-Math.sin(roll) * 1.3).setY(Math.cos(roll) * 1.3).addScaledVector(way, shred * Math.random() * 0.7);
        pool.puff(a, b, { soft: true, size: (0.34 + 0.2 * pull) * (1 + shred * (Math.random() * 1.6 - 0.3)), grow: 3.4, life: 0.5 + pull * 0.8, rise: -0.35, white: 1, cover: 0.5 * pull * (1 - shred * 0.6 * Math.random()), drag: 2.4, carried: 0.5 });
      }
    });
    // Pulled as hard as they can, the wings carry a veil on their backs that is gone at once
    const veil = smoothstep(s.load + damp, 2.45, 3.2) * smoothstep(pace, 24, 36);
    if (veil < 0.05) return;
    for (const [i, t] of this.tips.entries()) {
      if (Math.random() > (t.last.distanceTo(tips[i]!) / 1.6) * veil) continue;
      a.copy(at as THREE.Vector3).lerp(tips[i]!, 0.25 + Math.random() * 0.55).setY(a.y + 0.45);
      pool.puff(a, b.copy(way).multiplyScalar(0.8), { soft: true, size: 0.9, grow: 2, life: 0.22 + Math.random() * 0.12, rise: 0, white: 1, cover: 0.3 * veil, drag: 0.6, carried: 0 });
    }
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

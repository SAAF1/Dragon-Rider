import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import type { Expression, Mood } from './expression';
import { Speech, type Mouth } from './speech';

/**
 * A living face, on the shapes and bones that pipeline/blender/characters/faces.py makes: jaw, eye_L, eye_R and some thirty morph targets.
 *
 * Always on: blinking at uneven times, small jumps of the eyes, breath. Set through `expression`: a mood, speech and what to look at.
 * The eyes jump to their target at once and the lids go with them; turning the head after them is the business of whoever poses the body.
 */

/** Metres beyond which nobody can tell whether a face moves. */
const REACH = 15;
/** The eyes turn this far away from the way the head points, in radians: to the side, up and down. */
const SIDE = 0.48, UP = 0.35, DOWN = 0.42;

type Look = Partial<Record<string, number>>;
/** Shares of the shapes at full strength; `jaw` in degrees, `lids` how far they sink, `blinks` a minute. No face is even, so left and right differ. */
const MOODS: Record<Mood, Look & { blinks: number }> = {
  calm: { smile_L: 0.05, smile_R: 0.03, blinks: 14 },
  warm: { smile_L: 0.42, smile_R: 0.34, cheek_L: 0.36, cheek_R: 0.30, squint_L: 0.22, squint_R: 0.20, brow_up_L: 0.12, brow_up_R: 0.10, blinks: 13 },
  amused: { smile_L: 0.72, smile_R: 0.44, cheek_L: 0.62, cheek_R: 0.42, squint_L: 0.42, squint_R: 0.36, brow_up_L: 0.10, brow_up_R: 0.34, lip_up: 0.10, blinks: 16 },
  awed: { brow_up_L: 0.72, brow_up_R: 0.64, brow_worried: 0.18, wide_L: 0.48, wide_R: 0.48, jaw: 3.8, funnel: 0.10, smile_L: 0.34, smile_R: 0.28, cheek_L: 0.18, cheek_R: 0.15, blinks: 6 },
  proud: { smile_L: 0.30, smile_R: 0.20, press: 0.18, brow_up_L: 0.06, brow_up_R: 0.16, squint_L: 0.16, squint_R: 0.14, lids: 0.08, blinks: 10 },
  afraid: { brow_up_L: 0.62, brow_up_R: 0.56, brow_worried: 0.85, wide_L: 0.95, wide_R: 0.95, stretch: 0.38, frown: 0.18, jaw: 2.6, blinks: 26 },
  angry: { brow_down: 0.95, squint_L: 0.34, squint_R: 0.38, wide_L: 0.25, wide_R: 0.25, sneer_L: 0.34, sneer_R: 0.18, press: 0.45, frown: 0.28, blinks: 7 },
  grieving: { brow_worried: 1.0, brow_down: 0.22, frown: 0.72, squint_L: 0.26, squint_R: 0.30, lids: 0.17, press: 0.14, cheek_L: 0.12, cheek_R: 0.10, blinks: 20 },
  strained: { brow_down: 0.62, brow_worried: 0.18, squint_L: 0.62, squint_R: 0.72, cheek_L: 0.38, cheek_R: 0.46, stretch: 0.42, lower_down: 0.22, sneer_L: 0.20, sneer_R: 0.28, blinks: 22 },
};
/** Seconds that a part of the face takes to follow: brows and lids answer sooner than cheeks and the mouth. */
const slowness = (shape: string) => (/^(wide|lids)/.test(shape) ? 0.09 : /^brow/.test(shape) ? 0.16 : /^(squint|sneer|jaw)/.test(shape) ? 0.2 : 0.28);
const EASED = [...new Set(Object.values(MOODS).flatMap((m) => Object.keys(m)))].filter((k) => k !== 'blinks');
/** Every morph target that a model has to have. */
export const SHAPES_USED = [
  ...EASED.filter((s) => s !== 'jaw' && s !== 'lids'), 'blink_L', 'blink_R', 'blink_mid_L', 'blink_mid_R', 'look_up', 'look_down', 'look_left', 'look_right', 'round', 'tuck',
];
/** What speech leaves of a mood's own mouth: one can smile while speaking, but not press the lips together. */
const WHILE_SPEAKING: Look = { press: 0.1, frown: 0.55, stretch: 0.5, jaw: 0.35, smile_L: 0.95, smile_R: 0.95, funnel: 0.3, lower_down: 0.4 };

/** Mouths that hang down at rest under a beard have further to go. */
const SMILES: Readonly<Record<string, number>> = { soren: 1.2, villager_a: 1.8 };

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);

/** A bone that turns about the figure's own axes, whatever way the bone itself lies. */
class Joint {
  private readonly before: THREE.Quaternion;
  private readonly after: THREE.Quaternion;
  constructor(private readonly bone: THREE.Object3D, parentAtRest: THREE.Quaternion, atRest: THREE.Quaternion) {
    this.before = parentAtRest.clone().invert();
    this.after = atRest.clone();
  }
  turn(by: THREE.Quaternion): void {
    this.bone.quaternion.copy(this.before).multiply(by).multiply(this.after);
  }
}

export class Face {
  private static count = 0;
  private readonly meshes: { mesh: THREE.Mesh; index: Map<string, number> }[] = [];
  private readonly head: THREE.Object3D;
  private readonly headAtRest = new THREE.Quaternion();
  private readonly jaw: Joint;
  private readonly eyes: [Joint, Joint];
  private readonly eyeBones: [THREE.Object3D, THREE.Object3D];
  private readonly now = new Map<string, number>(EASED.map((k) => [k, 0]));
  private readonly random: () => number;
  private clock = 0;
  private nextBlink: number;
  private blinkAt = -9;
  private blinkLong = 0.24;
  /** Where the eyes point, and the small drift on top. Radians: to the figure's left, up. */
  private readonly gaze = { side: 0, up: 0, driftSide: 0, driftUp: 0, wanderSide: 0, wanderUp: 0 };
  private nextDrift = 0;
  private nextWander = 0;
  private speech?: Speech;
  private lastAt = 0;
  private readonly mouth: Mouth = {};
  private loud = 0;
  /** Wrinkles, read by the skin: forehead, between the brows, corners of the eyes, beside the mouth. */
  readonly creases = uniform(new THREE.Vector4());
  /** Set by the figure: how far away the camera was last. */
  distance = 0;
  /** For pictures: no blinking and no small movements of the eyes. */
  still = false;

  /** undefined if the model has no face bones. */
  static of(body: THREE.Object3D, name: string, expression: Expression): Face | undefined {
    const bones = ['head', 'jaw', 'eye_L', 'eye_R'].map((b) => body.getObjectByName(b));
    const meshes = [0, 1].map((i) => body.getObjectByName(`${name}_FACE${i}`));
    return bones.every((b) => b) && meshes.some((m) => m) ? new Face(bones as THREE.Object3D[], meshes.filter((m) => m) as THREE.Object3D[], name, expression) : undefined;
  }

  private constructor([head, jaw, left, right]: THREE.Object3D[], levels: THREE.Object3D[], name: string, readonly expression: Expression) {
    // Two of one model must not blink together
    let seed = [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483647, 7 + 7919 * Face.count++) || 1;
    this.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    this.head = head!;
    this.smiles = SMILES[name] ?? 1;
    let skeleton: THREE.Skeleton | undefined;
    for (const level of levels) level.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      if (node instanceof THREE.SkinnedMesh) skeleton ??= node.skeleton;
      if (node.morphTargetDictionary) this.meshes.push({ mesh: node, index: new Map(Object.entries(node.morphTargetDictionary)) });
    });
    const rest = (bone: THREE.Object3D) => {
      const i = skeleton!.bones.indexOf(bone as THREE.Bone);
      const turn = new THREE.Quaternion();
      skeleton!.boneInverses[i]!.clone().invert().decompose(new THREE.Vector3(), turn, new THREE.Vector3());
      return turn;
    };
    this.headAtRest.copy(rest(head!));
    this.jaw = new Joint(jaw!, this.headAtRest, rest(jaw!));
    this.eyes = [new Joint(left!, this.headAtRest, rest(left!)), new Joint(right!, this.headAtRest, rest(right!))];
    this.eyeBones = [left!, right!];
    this.nextBlink = 0.5 + this.random() * 3;
  }

  /** After the clips have posed the body, once a step. */
  update(dt: number): void {
    this.clock += dt;
    if (this.distance > REACH) return;
    const { expression } = this, mood = MOODS[expression.mood];
    const speaking = this.speak(dt);
    const talk = Math.min(this.loud * 1.4, 1);
    for (const shape of EASED) {
      const goal = (mood[shape] ?? 0) * expression.strength * (1 + ((WHILE_SPEAKING[shape] ?? 1) - 1) * talk);
      const was = this.now.get(shape)!;
      this.now.set(shape, was + (goal - was) * (1 - Math.exp(-dt / slowness(shape))));
    }
    this.see(dt);
    const lids = this.blink(mood.blinks);
    const at = (shape: string) => this.now.get(shape) ?? 0;
    // A breath parts the lips a hair's breadth and lifts the wings of the nose
    const breath = Math.sin(this.clock * 1.45) * 0.5 + 0.5;
    const { side, up } = this.pointed();
    // Stressed words lift the brows a little
    const accent = speaking ? Math.min((this.mouth.jaw ?? 0) / 8, 1) * talk * 0.16 : 0;
    const both = (shape: string, more = 0, times = 1) => { this.set(`${shape}_L`, at(`${shape}_L`) * times + more); this.set(`${shape}_R`, at(`${shape}_R`) * times + more); };
    both('smile', 0, this.smiles); both('cheek'); both('squint', talk * 0.04); both('wide');
    both('brow_up', this.lift(accent, dt));
    both('sneer', breath * 0.03);
    this.set('brow_down', at('brow_down'));
    this.set('brow_worried', at('brow_worried'));
    this.set('frown', at('frown'));
    for (const shape of ['press', 'stretch', 'round', 'funnel', 'tuck', 'lip_up', 'lower_down'] as const) this.set(shape, at(shape) + (this.mouth[shape] ?? 0));
    this.set('look_up', Math.max(up, 0) / 0.35);
    this.set('look_down', Math.max(-up, 0) / 0.38);
    this.set('look_left', Math.max(side, 0) / 0.4);
    this.set('look_right', Math.max(-side, 0) / 0.4);
    // Lids that are already lowered by looking down have less way to go
    for (const [i, s] of (['L', 'R'] as const).entries()) {
      const shut = Math.min(Math.max(lids[i]!, expression.blink, at('lids')), 1) * (1 - 0.3 * Math.min(Math.max(-up, 0) / 0.38, 1));
      const share = Math.max(shut, 0);
      this.set(`blink_${s}`, share);
      this.set(`blink_mid_${s}`, 4 * share * (1 - share)); // the lid runs over the ball, not straight through it
      if (share > 0) this.set(`wide_${s}`, at(`wide_${s}`) * (1 - share));
    }
    const lifted = (at('brow_up_L') + at('brow_up_R')) / 2 + this.lifted, squeezed = (at('squint_L') + at('squint_R') + at('cheek_L') + at('cheek_R')) / 2;
    this.creases.value.set(
      Math.min(lifted * 1.15 + at('brow_worried') * 0.5, 1), Math.min(at('brow_down') + at('brow_worried') * 0.45, 1),
      Math.min(squeezed * 0.9, 1), Math.min((at('smile_L') + at('smile_R')) * 0.75 + (at('sneer_L') + at('sneer_R')) * 0.6 + (this.mouth.stretch ?? 0) * 0.25, 1),
    );
    this.jaw.turn(turn.setFromAxisAngle(X, THREE.MathUtils.degToRad(Math.max(at('jaw') + (this.mouth.jaw ?? 0) + breath * 0.25, 0))));
  }

  private readonly smiles: number;
  private lifted = 0;
  private lift(goal: number, dt: number): number {
    return (this.lifted += (goal - this.lifted) * (1 - Math.exp(-dt / 0.14)));
  }

  /** For pictures: put one shape on top of what the face does, until the next update. */
  put(shape: string, share: number): void {
    if (shape === 'jaw') this.jaw.turn(turn.setFromAxisAngle(X, THREE.MathUtils.degToRad(share)));
    else this.set(shape, share);
  }

  private set(shape: string, share: number): void {
    for (const { mesh, index } of this.meshes) {
      const i = index.get(shape);
      if (i !== undefined) mesh.morphTargetInfluences![i] = Math.abs(share) < 1e-4 ? 0 : share;
    }
  }

  /** Moves this.mouth; true while the mouth speaks. */
  private speak(dt: number): boolean {
    const { line, speaking } = this.expression;
    this.loud += (speaking - this.loud) * (1 - Math.exp(-dt / 0.06));
    if (!line) {
      this.speech = undefined;
      for (const k in this.mouth) this.mouth[k as keyof Mouth] = 0;
      this.mouth.jaw = this.loud * 8;
      this.mouth.lower_down = this.loud * 0.12;
      return this.loud > 0.02;
    }
    if (this.speech?.text !== line.text) { this.speech = new Speech(line.text, line.seconds); this.lastAt = 0; }
    this.speech.at(line.at, this.mouth);
    // Softly spoken words move the lips almost as much as loud ones, but the jaw far less
    for (const k in this.mouth) this.mouth[k as keyof Mouth]! *= k === 'jaw' ? this.loud : Math.min(this.loud * 1.6, 1);
    if (this.random() < 0.85 * this.speech.ends(this.lastAt, line.at) && this.clock - this.blinkAt > 0.9) {
      this.startBlink();
      this.nextBlink = Math.max(this.nextBlink, this.clock + 1.2); // the next one waits its turn
    }
    this.lastAt = line.at;
    return line.at < this.speech.seconds;
  }

  private startBlink(): void {
    this.blinkAt = this.clock;
    this.blinkLong = 0.2 + this.random() * 0.1;
  }

  /** How far each eye is shut. Lids fall fast and rise slowly, and now and then a second blink follows the first. */
  private blink(aMinute: number): [number, number] {
    if (this.still) return [0, 0];
    if (this.clock > this.nextBlink) {
      this.startBlink();
      const usual = 60 / aMinute;
      this.nextBlink = this.clock + (this.random() < 0.12 ? 0.32 : Math.max(usual * (0.25 - 0.8 * Math.log(1 - this.random() * 0.95)), 0.7));
    }
    const shut = (t: number) => { const s = t / this.blinkLong; return s <= 0 || s >= 1 ? 0 : s < 0.32 ? ease(s / 0.32) : s < 0.42 ? 1 : 1 - ease((s - 0.42) / 0.58); };
    const t = this.clock - this.blinkAt;
    return [shut(t), shut(t - 0.008)];
  }

  private pointed(): { side: number; up: number } {
    const g = this.gaze;
    return { side: g.side + g.driftSide, up: g.up + g.driftUp };
  }

  private see(dt: number): void {
    const { gaze } = this, { look } = this.expression;
    if (this.still) Object.assign(gaze, { driftSide: 0, driftUp: 0, wanderSide: 0, wanderUp: 0 }), this.nextDrift = this.nextWander = this.clock + 1;
    let side: number, up: number;
    if (look) {
      // Into the head's own space, as it stood at rest: +z is ahead, +x to the figure's left
      this.eyeBones[0].getWorldPosition(from).add(this.eyeBones[1].getWorldPosition(way)).multiplyScalar(0.5);
      way.copy(look).sub(from).applyQuaternion(this.head.getWorldQuaternion(turn).invert()).applyQuaternion(this.headAtRest).normalize();
      side = Math.atan2(way.x, Math.max(way.z, 0.05));
      up = Math.asin(THREE.MathUtils.clamp(way.y, -1, 1));
    } else {
      if (this.clock > this.nextWander) {
        this.nextWander = this.clock + 0.9 + this.random() * 3.2;
        gaze.wanderSide = (this.random() + this.random() - 1) * 0.16;
        gaze.wanderUp = (this.random() + this.random() - 1) * 0.07 - 0.02;
      }
      side = gaze.wanderSide;
      up = gaze.wanderUp;
    }
    side = THREE.MathUtils.clamp(side, -SIDE, SIDE);
    up = THREE.MathUtils.clamp(up, -DOWN, UP);
    const far = Math.hypot(side - gaze.side, up - gaze.up);
    if (far > 0.35 && this.clock - this.blinkAt > 0.8) this.startBlink(); // people blink through large jumps
    // Eyes jump: some 400 degrees a second
    const step = Math.min(1, (7 * dt) / Math.max(far, 1e-5));
    gaze.side += (side - gaze.side) * step;
    gaze.up += (up - gaze.up) * step;
    if (this.clock > this.nextDrift) {
      this.nextDrift = this.clock + 0.25 + this.random() * 1.3;
      // Looking at a face, the eyes go from one eye of it to the other and to the mouth
      gaze.driftSide = (this.random() - 0.5) * 0.045;
      gaze.driftUp = (this.random() - 0.5) * 0.025;
    }
    const at = this.pointed();
    // What is close draws the eyes together
    const together = look ? Math.min(0.032 / Math.max(from.distanceTo(look), 0.25), 0.1) : 0.012;
    for (const [i, eye] of this.eyes.entries()) eye.turn(turn.setFromAxisAngle(Y, at.side + (i === 0 ? -together : together)).multiply(tilt.setFromAxisAngle(X, -at.up)));
  }
}

const turn = new THREE.Quaternion(), tilt = new THREE.Quaternion(), from = new THREE.Vector3(), way = new THREE.Vector3();
const ease = (x: number) => x * x * (3 - 2 * x);


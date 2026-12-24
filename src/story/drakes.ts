import * as THREE from 'three/webgpu';
import { float, mx_noise_float, normalView, positionLocal, uniform, vec3 } from 'three/tsl';
import { steadyMotion } from '../dragon/flight';
import { Dragon } from '../dragon/dragon';
import type { Raid, Raider } from './raid';
import { Sparks } from './sets';

const CRIMSON = new THREE.Color(2.6, 0.5, 0.36);
const EMBER = new THREE.Color(3.4, 1.35, 0.25), WILDFIRE = new THREE.Color(3.2, 0.72, 0.07), SMOKY = new THREE.Color(1.1, 0.2, 0.02);
/** Most fire balls drawn at once: bolts in the air, and flames on the decks. */
const BALLS = 90, FLAMES = 13;

const at = new THREE.Vector3(), way = new THREE.Vector3(), helper = new THREE.Object3D();
const chance = (n: number) => { const s = Math.sin(n * 91.7 + 4.1) * 43758.5453; return s - Math.floor(s); };

/** Draws what the rules in raid.ts say: the two drakes, the fire they spit, Vael's embers and the burning decks. */
export class Drakes {
  readonly object = new THREE.Group();
  readonly sparks = new Sparks(420);
  private readonly balls: THREE.InstancedMesh;
  private readonly clock = uniform(0);
  private readonly motions = [steadyMotion(), steadyMotion()];
  private readonly moods: string[] = [];
  private readonly beats = [0, 0.4];
  private drip = 0;

  private constructor(private readonly bodies: Dragon[]) {
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const lick = mx_noise_float(positionLocal.mul(2.2).add(vec3(0, 0, this.clock.mul(5)))) as unknown as THREE.Node<'float'>;
    // Bright in the middle and ragged at the edge
    const core = normalView.z.abs().pow(1.7) as unknown as THREE.Node<'float'>;
    material.opacityNode = core.mul(float(0.75).add(lick.mul(0.6)));
    this.balls = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), material, BALLS);
    this.balls.frustumCulled = false;
    for (let i = 0; i < BALLS; i++) this.balls.setColorAt(i, EMBER);
    this.object.add(...bodies.map((b) => b.object), this.balls, this.sparks);
    this.object.visible = false;
  }

  static async load(): Promise<Drakes> {
    return new Drakes(await Dragon.wild('vael', 2, CRIMSON, 'tier_2_soarer'));
  }

  /** Where a drake's jaws are. */
  mouth(i: number): THREE.Vector3 {
    const jaw = this.bodies[i]!.socket('socket_breath_origin') ?? this.bodies[i]!.object;
    return jaw.getWorldPosition(new THREE.Vector3());
  }

  update(raid: Raid | undefined, decks: readonly THREE.Vector3[], camera: THREE.Camera, time: number, dt: number): void {
    this.object.visible = !!raid;
    if (!raid) return void (this.moods.length = 0);
    this.clock.value = time;
    raid.raiders.forEach((r, i) => this.pose(r, i, time, dt, camera));
    this.drip += dt;
    const drips = this.drip > 0.035;
    if (drips) this.drip = 0;

    let n = 0;
    const ball = (p: THREE.Vector3, size: number, long: number, along: THREE.Vector3 | undefined, colour: THREE.Color) => {
      if (n >= BALLS) return;
      helper.position.copy(p);
      helper.rotation.set(0, 0, 0);
      if (along) helper.lookAt(helper.position.clone().add(along));
      helper.scale.set(size, along ? size : size * long, along ? size * long : size);
      helper.updateMatrix();
      this.balls.setMatrixAt(n, helper.matrix);
      this.balls.setColorAt(n++, colour);
    };
    for (const b of raid.bolts) {
      const mine = b.at >= 0;
      at.set(b.x, b.y, b.z);
      way.set(b.vx, b.vy, b.vz);
      ball(at, mine ? 0.55 : 1.5, mine ? 4.5 : 2, way, mine ? EMBER : WILDFIRE);
      ball(at, mine ? 1.2 : 2.8, mine ? 2.4 : 1.6, way, SMOKY);
      if (drips) this.sparks.throw(mine ? 1 : 3, at, way.multiplyScalar(0.12), mine ? 1.2 : 3, WILDFIRE, mine ? 0.35 : 0.7, mine ? 0.07 : 0.13);
    }
    raid.raiders.forEach((r, i) => {
      if (r.mood !== 'warn' && r.mood !== 'burn') return;
      const mouth = this.mouth(i);
      ball(mouth, 0.5 + r.time * 1.3, 1, undefined, WILDFIRE);
      if (r.mood === 'burn' && drips) {
        const deck = decks[r.target % decks.length]!;
        this.sparks.throw(9, mouth, way.copy(deck).sub(mouth).normalize().multiplyScalar(58), 5, WILDFIRE, 1, 0.28);
      }
    });
    for (const deck of raid.burning) {
      for (let k = 0; k < FLAMES; k++) {
        const age = (time * (0.7 + chance(k) * 0.5) + chance(k + 40)) % 1, r = Math.sqrt(chance(k + 80)) * 4.2, a = chance(k + 120) * 6.3;
        at.copy(decks[deck]!).add(way.set(Math.sin(a) * r + age * 0.8, age * 3.4, Math.cos(a) * r));
        ball(at, (1.15 - age) * (0.6 + chance(k + 160) * 0.7), 1.9, undefined, age < 0.35 ? WILDFIRE : SMOKY);
      }
      if (drips && Math.random() < 0.4) this.sparks.throw(1, at, way.set(1, 7, 0), 2, WILDFIRE, 1.8, 0.1);
    }
    this.balls.count = n;
    this.balls.visible = n > 0;
    this.balls.instanceMatrix.needsUpdate = true;
    this.balls.instanceColor!.needsUpdate = true;
    this.sparks.update(dt);
  }

  private pose(r: Raider, i: number, time: number, dt: number, camera: THREE.Camera): void {
    const body = this.bodies[i]!, motion = this.motions[i]!;
    body.object.visible = r.mood !== 'gone';
    if (r.mood === 'gone') return;
    const effort = r.mood === 'dive' ? 0.1 : r.mood === 'reel' ? 0.25 : r.mood === 'burn' ? 0.3 : r.pitch > -0.05 ? 0.9 : 0.4;
    motion.effort += (effort - motion.effort) * (1 - Math.exp(-3 * dt));
    this.beats[i]! += (0.4 + 0.5 * motion.effort) * dt;
    motion.beat = this.beats[i]!;
    motion.time = time + i * 7;
    motion.tuck += ((r.mood === 'dive' ? 0.7 : 0) - motion.tuck) * (1 - Math.exp(-4 * dt));
    motion.speed = r.speed;
    motion.bank = r.bank * THREE.MathUtils.RAD2DEG;
    motion.load = 1 + Math.abs(r.bank) * 0.6;
    body.fly(r, motion, dt);
    if (this.moods[i] !== r.mood) {
      if (r.mood === 'warn' || r.mood === 'burn') body.act('breath');
      if (r.mood === 'reel') body.hit(way.set(Math.random() - 0.5, 0.5, -1).normalize(), 0.9);
      this.moods[i] = r.mood;
    }
    body.update(camera, time);
  }

  /** A burst of fire where something was hit. */
  burst(p: THREE.Vector3, n: number): void {
    this.sparks.throw(n, p, way.set(0, 2, 0), 9, WILDFIRE, 0.7, 0.085);
  }
}

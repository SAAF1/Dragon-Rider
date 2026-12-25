import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import { retire } from '../rendering/hold';
import { crystals, iceMaterial, type Beacon } from '../world/crown';
import type { Stage } from './stage';
import type { Cue } from '../dragon/puppet';

const { clamp, smoothstep } = THREE.MathUtils;
const v = new THREE.Vector3(), w = new THREE.Vector3();
const FROST = new THREE.Color(0.16, 0.3, 0.42);
/** Crusts that lock the hearth, and blows of the torch that each takes. */
const LOCKS = 4, BLOWS = 2;
/** Seconds between the press of the key and the moment that the torch strikes, and until the next blow. */
const LANDS = 0.16, AGAIN = 0.42;
const REACH = 3.6;

interface Lock { at: THREE.Vector3; mesh: THREE.Mesh; left: number; shake: number }

/** Kael on the lantern floor of a beacon, in the gale: breaks the ice that locks the hearth, while Vael circles outside. */
export class Spire {
  readonly object = new THREE.Group();
  readonly locks: Lock[] = [];
  private since = 9;
  private struck = true;
  private blow = new THREE.Vector3();
  private leap?: { from: THREE.Vector3; to: THREE.Vector3; t: number; seconds: number } | undefined;
  private readonly shape = crystals(26, 7);
  private readonly skin = iceMaterial();

  constructor(private readonly stage: Stage, readonly beacon: Beacon) {
    const { floor, size, open } = beacon;
    for (let i = 0; i < LOCKS; i++) {
      // All but the side where one lands
      const a = open + ((i + 1) / (LOCKS + 1)) * Math.PI * 2;
      const mesh = new THREE.Mesh(this.shape, this.skin), at = new THREE.Vector3(floor.x + Math.sin(a) * 12.6 * size, floor.y, floor.z + Math.cos(a) * 12.6 * size);
      at.copy(stage.ground(at.setY(floor.y + 1)));
      mesh.position.copy(at);
      mesh.rotation.y = a * 3;
      mesh.scale.setScalar(0.28);
      this.locks.push({ at, mesh, left: BLOWS, shake: 0 });
      this.object.add(mesh);
    }
    stage.root.add(this.object);
  }

  get left(): number {
    return this.locks.filter((l) => l.left > 0).length;
  }

  /** The nearest crust that still holds. */
  next(): Lock | undefined {
    const p = this.stage.hero.position;
    return this.locks.filter((l) => l.left > 0).sort((a, b) => a.at.distanceTo(p) - b.at.distanceTo(p))[0];
  }

  /** Where one comes down on the floor, just inside the broken wall. */
  get landing(): THREE.Vector3 {
    const { floor, open, size } = this.beacon;
    return v.set(floor.x + Math.sin(open) * 14 * size, floor.y, floor.z + Math.cos(open) * 14 * size).clone();
  }

  /** Off Vael's back and onto the floor in one long leap. */
  vault(from: THREE.Vector3): void {
    const { hero } = this.stage, to = this.stage.ground(this.landing.setY(this.beacon.floor.y + 1));
    this.leap = { from: from.clone(), to, t: 0, seconds: clamp(from.distanceTo(to) / 24, 0.9, 4) };
    hero.position.copy(from);
    hero.heading = Math.atan2(to.x - from.x, to.z - from.z);
    hero.still = 'fall';
  }

  /** Kael steps back to where the fire can be watched from. */
  stand(): void {
    const { floor, open, size } = this.beacon, a = open - 0.98, r = 11.4 * size; // on the other side the floor has broken away
    const at = this.stage.ground(new THREE.Vector3(floor.x + Math.sin(a) * r, floor.y + 1, floor.z + Math.cos(a) * r));
    this.stage.hero.put(at, Math.atan2(floor.x + Math.sin(open) * 9 - at.x, floor.z + Math.cos(open) * 9 - at.z));
    this.stage.putTorch();
  }

  get landed(): boolean {
    return !this.leap;
  }

  update(dt: number, time: number): void {
    const { stage, leap } = this, { hero, feet } = stage;
    if (leap) {
      leap.t = Math.min(1, leap.t + dt / leap.seconds);
      const t = leap.t;
      hero.position.lerpVectors(leap.from, leap.to, t).y += Math.sin(t * Math.PI) * 5 * (1 - t * 0.4);
      hero.walker.put(hero.position, hero.heading);
      if (t < 1) return;
      this.leap = undefined;
      hero.put(leap.to, hero.heading);
      stage.putTorch();
      hero.still = undefined;
      hero.stunned = 0.3;
      audio.play('step_rock', hero.position, { gain: 3, speed: 0.7 });
      stage.sparks.throw(24, hero.position, w.set(0, 2, 0), 5, FROST, 0.8, 0.035);
      return;
    }
    this.gale(dt, time);
    this.since += dt;
    if (feet.tool && this.since > AGAIN && hero.mode === 'walk') {
      const near = this.next();
      if (near && near.at.distanceTo(hero.position) < REACH + 1) hero.face(Math.atan2(near.at.x - hero.position.x, near.at.z - hero.position.z), 0.8);
      hero.swing();
      this.since = 0;
      this.struck = false;
      audio.play('torch_whoosh', hero.position);
    }
    if (!this.struck && this.since > LANDS) {
      this.struck = true;
      const hit = this.next();
      if (hit && hit.at.distanceTo(hero.position) < REACH) this.crack(hit);
    }
    for (const l of this.locks) {
      l.shake *= Math.exp(-dt * 7);
      if (l.left <= 0) l.mesh.scale.multiplyScalar(Math.exp(-dt * 13));
      if (l.mesh.scale.x < 0.02) l.mesh.visible = false;
      l.mesh.position.set(l.at.x + Math.sin(time * 71) * l.shake * 0.12, l.at.y, l.at.z + Math.sin(time * 83 + 1) * l.shake * 0.12);
      if (l.left <= 0) continue;
      // Nobody walks through ice
      const { position: p } = hero.walker, x = p.x - l.at.x, z = p.z - l.at.z, d = Math.hypot(x, z);
      if (d < 1.9 && d > 0.01 && Math.abs(p.y - l.at.y) < 3) { p.x = l.at.x + (x / d) * 1.9; p.z = l.at.z + (z / d) * 1.9; }
    }
  }

  private crack(l: Lock): void {
    const { stage, beacon } = this;
    l.left--;
    l.shake = 1;
    v.copy(l.at).setY(l.at.y + 1.4);
    const done = l.left <= 0;
    stage.sparks.throw(done ? 90 : 34, v, w.set(0, done ? 6 : 3, 0), done ? 9 : 5, FROST, done ? 1.5 : 0.8, done ? 0.09 : 0.045);
    audio.play(done ? 'egg_hatch' : 'egg_crack', l.at, { speed: 0.7, gain: done ? 5 : 4 });
    if (!done) return void l.mesh.scale.multiplyScalar(0.9);
    // The crown over the hearth gives way piece by piece
    beacon.ice.value = Math.max(0.04, beacon.ice.value - 0.24);
    stage.sparks.throw(150, v.copy(beacon.mouth), w.set(0, 8, 0), 11, FROST, 1.7, 0.055);

  }

  /** The gale leans on Kael. A strong gust makes them stagger, but it never takes them off the floor by itself. */
  private gale(dt: number, time: number): void {
    const { hero } = this.stage, { floor, size, open } = this.beacon, gust = smoothstep(Math.sin(time * 0.83) * 0.6 + Math.sin(time * 1.9 + 2) * 0.4, 0.35, 0.95);
    this.blow.set(-Math.cos(open), 0, Math.sin(open)).multiplyScalar(0.45 + 1.5 * gust);
    const { position: p } = hero.walker, x = p.x - floor.x, z = p.z - floor.z, r = Math.hypot(x, z), out = (x * this.blow.x + z * this.blow.z) / Math.max(r, 0.1);
    const room = out > 0 ? 1 - smoothstep(r, 11 * size, 15 * size) : 1;
    p.x += this.blow.x * room * dt;
    p.z += this.blow.z * room * dt;
  }

  /** Where Vael flies while Kael works: rounds outside the walls, always in view of the open side. */
  round(time: number): Cue {
    const { mouth, size } = this.beacon, a = time * 0.42, r = 46 * size + 26;
    return { at: new THREE.Vector3(mouth.x + Math.sin(a) * r, mouth.y + 7 + Math.sin(time * 0.7) * 5, mouth.z + Math.cos(a) * r), going: new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)).multiplyScalar(0.42 * r), fast: 40, grip: 30 };
  }

  /** Vael before the open side, wings beating, throat over the hearth. */
  hover(time: number): Cue {
    // To the side of the opening's middle, where Kael can see all of them past the pillar
    const { mouth, size, open } = this.beacon, r = 25 * size + 5, a = open + 0.42;
    return { at: new THREE.Vector3(mouth.x + Math.sin(a) * r, mouth.y + 5 + Math.sin(time * 2.1) * 0.7, mouth.z + Math.cos(a) * r), face: a + Math.PI, fast: 26, grip: 26 };
  }

  dispose(): void {
    retire(this.object);
  }
}

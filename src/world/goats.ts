import * as THREE from 'three/webgpu';
import { texture, vec3 } from 'three/tsl';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { loadAsset } from './assets';
import { HEED } from './folk';
import { Herd, type Member } from './herd';
import { rng } from './noise';

/** The village's own stock: small, pale kin of the crag-rams. How they are to the wild ones in size. */
const SMALL = 0.62;
/** Metres that one walks in a second of the model's own walk, at full size. */
const WALK = 0.651;
const COATS = [[2.3, 2.05, 1.7], [1.5, 1.15, 0.85], [1.9, 1.75, 1.55], [0.95, 0.85, 0.78]] as const;

interface Goat { body: Member; home: THREE.Vector3; goal?: THREE.Vector3 | undefined; left: number }

const v = new THREE.Vector3();

/** Goats that potter about a place, nibble at what lies there, look up at dragons and get out of people's way. */
export class Goats extends THREE.Group {
  private readonly herd: Herd;
  private readonly goats: Goat[] = [];
  private readonly random = rng(31);
  private last = -1;

  static model(): Promise<GLTF> {
    return loadAsset('crag_ram');
  }

  constructor(model: GLTF, homes: readonly THREE.Vector3[]) {
    super();
    this.herd = new Herd('crag_ram', model, homes.length, {
      switchAt: [1.6, 6, 18], until: 55,
      look: (source, { tint }) => {
        const material = new THREE.MeshStandardNodeMaterial().copy(source as never) as THREE.MeshStandardNodeMaterial;
        material.colorNode = (source.map ? texture(source.map).rgb : vec3(0.075, 0.065, 0.055)).mul(tint) as unknown as THREE.Node<'vec3'>;
        return material;
      },
    });
    this.add(this.herd);
    homes.forEach((home, i) => {
      const body = this.herd.join(), coat = COATS[i % COATS.length]!;
      body.position.copy(home);
      body.heading = this.random() * 6.3;
      body.size = SMALL * (0.85 + this.random() * 0.25);
      body.tint.setRGB(coat[0], coat[1], coat[2]);
      body.play(i % 2 ? 'graze' : 'idle', { fade: 0, at: this.random() * 5 });
      this.goats.push({ body, home, left: this.random() * 8 });
    });
  }

  update(time: number, camera: THREE.Camera): void {
    const dt = this.last < 0 ? 0 : THREE.MathUtils.clamp(time - this.last, 0, 0.25);
    this.last = time;
    for (const goat of this.goats) if (goat.body.position.distanceTo(camera.position) < 90) this.live(goat, dt);
    this.herd.update(dt, camera);
  }

  private live(goat: Goat, dt: number): void {
    const { body, home } = goat, { dragon, player } = HEED;
    const afraid = HEED.raid || (!!dragon && dragon.distanceTo(body.position) < 50);
    goat.left -= dt;
    if (!goat.goal && player && player.distanceTo(body.position) < 1.3) {
      // Out of the way, but never far from home
      v.copy(body.position).sub(player).setY(0).normalize().multiplyScalar(1.4).add(body.position);
      goat.goal = this.within(v, home);
    }
    if (goat.goal) {
      const dx = goat.goal.x - body.position.x, dz = goat.goal.z - body.position.z, far = Math.hypot(dx, dz), pace = WALK * body.size * (afraid ? 2 : 1.15);
      if (far > 0.06) {
        const turn = Math.atan2(dx, dz) - body.heading, short = Math.atan2(Math.sin(turn), Math.cos(turn));
        body.heading += short * (1 - Math.exp(-4 * dt));
        // First round, then off
        const step = Math.min(pace * dt * Math.max(Math.cos(short), 0.1), far);
        body.position.x += (dx / far) * step;
        body.position.z += (dz / far) * step;
        return body.play('walk', { rate: afraid ? 2 : 1.15, fade: 0.25 });
      }
      goat.goal = undefined;
      goat.left = 3 + this.random() * 7;
      body.play(this.random() < 0.7 ? 'graze' : 'idle', { fade: 0.4 });
    }
    if (afraid) return body.play('idle', { rate: 1.8, fade: 0.2 });
    if (goat.left > 0) return;
    if (this.random() < 0.55) goat.goal = this.within(v.set(home.x + (this.random() - 0.5) * 3, home.y, home.z + (this.random() - 0.5) * 3), home);
    else {
      goat.left = 4 + this.random() * 8;
      body.play(body.clip === 'graze' ? 'idle' : 'graze', { fade: 0.5 });
    }
  }

  private within(at: THREE.Vector3, home: THREE.Vector3): THREE.Vector3 {
    return at.clone().sub(home).clampLength(0, 1.1).add(home);
  }
}

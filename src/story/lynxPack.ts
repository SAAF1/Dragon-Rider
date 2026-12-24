import * as THREE from 'three/webgpu';
import { HERO_LAYER } from '../rendering/atmosphere';
import { loadCreature, type Creature, type Layer } from '../world/wildlife';
import type { Lynx, LynxFight } from './lynxFight';
import { FIGHT } from './lynxFight';
import type { Site } from './sets';

type Act = Layer<'crag_lynx'>;
const PERCH = 6.5, CLIMB = 9;

/** Draws what the rules in lynxFight.ts say. */
export class LynxPack {
  readonly object = new THREE.Group();

  private constructor(private readonly bodies: Creature<'crag_lynx'>[]) {
    this.object.add(...bodies);
    this.object.visible = false;
    this.object.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = true;
      node.layers.enable(HERO_LAYER);
    });
  }

  static async load(): Promise<LynxPack> {
    const bodies = await Promise.all([1.06, 0.98, 1.02].map(async (size) => {
      const body = await loadCreature('crag_lynx');
      body.scale.setScalar(size);
      return body;
    }));
    return new LynxPack(bodies);
  }

  place(lynx: Lynx, site: Site, out: THREE.Vector3): THREE.Vector3 {
    return out.copy(site.at(lynx.x, this.height(lynx), lynx.z));
  }

  private height({ mood, time }: Lynx): number {
    if (mood === 'arrive') return PERCH * Math.max(0, 1 - (time / FIGHT.arrive / 0.75) ** 2);
    if (mood === 'flee') return CLIMB * (time / FIGHT.climb) ** 1.3;
    return 0;
  }

  update(fight: LynxFight | undefined, site: Site, camera: THREE.Camera, time: number): void {
    this.object.visible = !!fight;
    if (!fight) return;
    fight.pack.forEach((lynx, i) => {
      const body = this.bodies[i]!;
      body.visible = lynx.mood !== 'wait' && lynx.mood !== 'gone';
      if (!body.visible) return;
      this.place(lynx, site, body.position);
      const climbing = lynx.mood === 'flee' && lynx.time > 0.02;
      const crouched = lynx.mood === 'crouch' ? Math.min(lynx.time / 0.25, 1) : 0;
      body.rotation.set(climbing ? -1.25 : 0, lynx.heading + site.turn, 0, 'YXZ');
      // Sinks, and quivers before the jump
      body.position.y -= crouched * 0.06;
      if (crouched) body.position.addScaledVector(body.getWorldDirection(new THREE.Vector3()), Math.sin(time * 38) * 0.012 * crouched);
      body.pose(...this.clips(lynx, body, time + i * 3.1));
      body.chooseLevel(camera, i ? 1 : 0);
    });
  }

  private clips({ mood, time, run }: Lynx, body: Creature<'crag_lynx'>, clock: number): Act[] {
    const stalk = body.duration('stalk'), pounce = body.duration('pounce');
    switch (mood) {
      case 'arrive': return [['pounce', Math.min(0.45 + time * 0.5, 0.98) * pounce, 1]];
      case 'circle': return [['stalk', run / 0.95, 1]];
      case 'crouch': return [['stalk', stalk * 0.02, 1]];
      case 'lunge': return [['pounce', Math.min(0.25 + time * 1.05, 0.95) * pounce, 1]];
      case 'recover': return [['stalk', stalk * 0.02, Math.max(0, 1 - time * 1.6)], ['idle', clock, Math.min(1, time * 1.6)]];
      case 'stagger': return [['hit', Math.min(time / FIGHT.stagger, 0.98) * body.duration('hit'), 1]];
      case 'flee': return [['run', (run + time * 5) / 4.9, 1]];
      default: return [['idle', clock, 1]];
    }
  }
}

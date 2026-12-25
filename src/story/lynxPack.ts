import * as THREE from 'three/webgpu';
import { Figure } from '../characters/figure';
import type { Lynx, LynxFight, Mood } from './lynxFight';
import { FIGHT, LANDS } from './lynxFight';
import type { Site } from './sets';
import { EyeShine } from './eyeShine';

const PERCH = 6.5, CLIMB = 9;

/** Draws what the rules in lynxFight.ts say. */
export class LynxPack {
  readonly object = new THREE.Group();

  private readonly moods: string[] = [];
  private readonly eyes: EyeShine[];

  private constructor(private readonly bodies: Figure[]) {
    this.object.add(...bodies.map((b) => b.object));
    this.object.visible = false;
    this.eyes = bodies.map((b) => new EyeShine(b.object));
    this.object.add(...this.eyes.flatMap((e) => e.glints));
  }

  static async load(): Promise<LynxPack> {
    const bodies = await Promise.all([1.06, 0.98, 1.02].map(async (size) => {
      const body = await Figure.load('crag_lynx');
      if (!body) throw new Error('No model of the lynx');
      body.object.scale.setScalar(size);
      body.finest = 1; // the coat hides the rest
      return body;
    }));
    return new LynxPack(bodies);
  }

  place(lynx: Lynx, site: Site, out: THREE.Vector3): THREE.Vector3 {
    return out.copy(site.at(lynx.x, this.height(lynx), lynx.z));
  }

  private height({ mood, time }: Lynx): number {
    if (mood === 'arrive') return PERCH * Math.max(0, 1 - (time / FIGHT.arrive / LANDS) ** 2);
    if (mood === 'flee') return CLIMB * (time / FIGHT.climb) ** 1.3;
    // Thrown back off its feet
    if (mood === 'stagger') return 0.45 * Math.max(0, 1 - ((time / FIGHT.stagger) * 2.6 - 1) ** 2);
    return 0;
  }

  update(fight: LynxFight | undefined, site: Site, camera: THREE.Camera, time: number, dt: number): void {
    this.object.visible = !!fight;
    if (!fight) return void (this.moods.length = 0);
    fight.pack.forEach((lynx, i) => {
      const figure = this.bodies[i]!, body = figure.object;
      body.visible = lynx.mood !== 'wait' && lynx.mood !== 'gone';
      if (!body.visible) return this.eyes[i]!.hide();
      const from = body.position.clone();
      this.place(lynx, site, body.position);
      const climbing = lynx.mood === 'flee' && lynx.time > 0.02;
      body.rotation.set(climbing ? -1.25 : 0, lynx.heading + site.turn, 0, 'YXZ');
      // It quivers before the jump
      if (lynx.mood === 'crouch') body.position.addScaledVector(body.getWorldDirection(ahead), Math.sin(time * 38) * 0.01);
      const pace = dt > 0 ? Math.min(from.distanceTo(body.position) / dt, 8) : 0;
      this.move(figure, lynx.mood, pace, this.moods[i] !== lynx.mood);
      this.moods[i] = lynx.mood;
      figure.update(dt, camera);
      this.eyes[i]!.shine(camera);
    });
  }

  private move(figure: Figure, mood: Mood, pace: number, fresh: boolean): void {
    const step = (clip: 'prowl' | 'run' | 'flee') => figure.play(clip, { fade: 0.2, rate: pace / figure.clips[clip]!.speed! });
    if (mood === 'circle') return pace < 0.15 ? figure.play('snarl') : step(pace > 2.6 ? 'run' : 'prowl');
    if (mood === 'flee') return figure.play('flee', { fade: 0.1, rate: Math.max(pace / figure.clips.flee!.speed!, 0.8) });
    if (mood === 'watch') return figure.play('snarl', { fade: 0.4 });
    if (!fresh) return;
    if (mood === 'crouch') figure.play('crouch', { fade: 0.15, rate: 2 });
    else if (mood === 'arrive' || mood === 'lunge') figure.play('lunge', { fade: 0.05, rate: 1.7 });
    else if (mood === 'recover') figure.play('snarl', { fade: 0.35 });
    else if (mood === 'stagger') figure.play('hit', { fade: 0.05 });
  }
}

const ahead = new THREE.Vector3();

import * as THREE from 'three/webgpu';
import type { Expression } from '../characters/expression';
import type { Figure } from '../characters/figure';

export type Act = 'idle' | 'walk' | 'run' | 'rise' | 'fall' | 'land' | 'glide' | 'hook' | 'swing' | 'kneel' | 'offer' | 'stagger' | 'ride';
export interface Showing { act: Act; /** Metres per second over the ground. */ pace: number; /** Holding the torch. */ armed: boolean; /** Counts up with every swing. */ swings: number }

/** A character from src/characters, told what they do instead of which clip to play. */
export class Person {
  private act = '';

  constructor(private readonly figure: Figure) {}

  get expression(): Expression {
    return this.figure.expression;
  }

  get object(): THREE.Object3D {
    return this.figure.object;
  }

  socket(name: string): THREE.Object3D {
    return this.figure.socket(name) ?? this.figure.object;
  }

  show({ act, pace, armed, swings }: Showing, dt: number, camera: THREE.Camera): void {
    const { figure } = this;
    // Walking keeps its rate in step with the ground on every call; everything else starts once
    const id = act === 'swing' ? `swing${swings}` : act === 'idle' ? `idle${armed}` : act;
    if (act === 'walk' || act === 'run') figure.play(act, { fade: 0.18, rate: pace / figure.clips[act]!.speed! });
    else if (id !== this.act) {
      switch (act) {
        case 'idle': figure.play(armed ? 'torch_idle' : 'idle', { fade: this.act === 'kneel' ? 0.6 : 0.22 }); break;
        case 'rise': figure.play('jump', { fade: 0.08, rate: 1.9 }); break;
        case 'fall': figure.play('fall', { fade: 0.25 }); break;
        case 'land': figure.play('land', { fade: 0.06, rate: 1.4 }); break;
        case 'glide': figure.play('glide', { fade: 0.35 }); break;
        case 'hook': figure.play('hook_throw', { fade: 0.08, rate: 2.2 }); break;
        case 'swing': figure.play(swings % 2 ? 'torch_swing_right' : 'torch_swing_left', { fade: 0.06, rate: SWING_RATE }); break;
        case 'kneel': figure.play('kneel', { fade: 0.3, rate: this.act === 'offer' ? 3 : 1 }); break;
        case 'offer': figure.play('reach', { fade: 0.35, rate: 0.9 }); break;
        case 'stagger': figure.play('stagger', { fade: 0.06, rate: 1.4 }); break;
        case 'ride': figure.play('ride', { fade: 0.3 }); break;
      }
    }
    this.act = id;
    figure.update(dt, camera);
  }
}

/** The torch clips take 0.87 s and strike after 0.36 s: slow for a player. */
export const SWING_RATE = 1.8;

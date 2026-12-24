import * as THREE from 'three/webgpu';
import { float } from 'three/tsl';
import { shared } from './shared';

/** A lamp or a flame near the player. */
export interface Candle {
  /** The same as long as it is the same lamp, wherever that is carried. */
  id: object;
  at: THREE.Vector3;
  /** What arrives at the player. */
  arrives: number;
}

/**
 * Once the sun has set, its sharp shadow map is free, and the lamp that counts most for the player takes it over. Shadows of one lamp fade out before
 * those of the next fade in.
 */
class Key {
  /** 0 while the sharp map belongs to the sun, 1 when it belongs to the lamp. */
  readonly on = shared(0);
  readonly at = shared(new THREE.Vector3());
  /** 1 while the lamp is the free fire of light/fires.ts, and not one of world/lamps.ts. */
  readonly fire = shared(0);
  /** What the sharp shadow map says here. Set by rendering/atmosphere.ts. */
  shade: THREE.Node<'float'> = float(1);
  private held?: object | undefined;

  /** True while the sharp map has to be drawn from the lamp. */
  get lit(): boolean {
    return this.held !== undefined;
  }

  choose(candles: readonly Candle[], fire: object, dt: number): void {
    const now = candles.find((c) => c.id === this.held);
    let best = now;
    // Another lamp has to be a good deal brighter, or shadows would jump back and forth between two
    for (const c of candles) if (c.arrives > (best === now ? (now?.arrives ?? 0) * 1.6 : best!.arrives)) best = c;
    if (best !== now || !best) {
      this.on.value = Math.max(0, this.on.value - dt * 4);
      if (this.on.value === 0 || !now) this.held = best?.id;
      if (!now) this.on.value = 0;
    } else this.on.value = Math.min(1, this.on.value + dt * 2.5);
    const here = candles.find((c) => c.id === this.held);
    if (here) this.at.value.copy(here.at);
    this.fire.value = this.held === fire ? 1 : 0;
  }

  /** For a single picture: no fading. */
  settle(): void {
    if (this.held) this.on.value = 1;
  }
}
export const KEY = new Key();

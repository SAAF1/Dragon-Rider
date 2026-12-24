import type * as THREE from 'three/webgpu';

export const MOODS = ['calm', 'warm', 'amused', 'awed', 'proud', 'afraid', 'angry', 'grieving', 'strained'] as const;
export type Mood = (typeof MOODS)[number];

/** What a face should show. Whoever stages a scene writes it, and the model shows as much of it as it has bones for. */
export interface Expression {
  mood: Mood;
  /** How much of the mood shows, 0 to 1. */
  strength: number;
  /** How far the mouth is open for the syllable being spoken now, 0 to 1. */
  speaking: number;
  /** The words being spoken, how long they take in all, and how many seconds of that have passed. They shape the mouth; speaking is then how loud. */
  line?: { text: string; seconds: number; at: number } | undefined;
  /** What the eyes rest on, in the world. */
  look?: THREE.Vector3 | undefined;
  /** 1 is shut. Comes on top of the blinking that a face does by itself. */
  blink: number;
}

export const plainFace = (): Expression => ({ mood: 'calm', strength: 0, speaking: 0, look: undefined, blink: 0 });

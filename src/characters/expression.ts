import type * as THREE from 'three/webgpu';

/** What a talk or a scene asks of a person's face. src/characters/face.ts turns it into lids, brows, mouth and eyes. */

export const MOODS_OF_PEOPLE = ['calm', 'warm', 'amused', 'awed', 'proud', 'afraid', 'angry', 'grieving', 'strained'] as const;
export type Mood = (typeof MOODS_OF_PEOPLE)[number];

/** The subtitle being spoken. The mouth follows its letters. */
export interface Line {
  text: string;
  /** How long it lasts in all. */
  seconds: number;
  /** How many seconds into it we are now. */
  at: number;
}

export interface Expression {
  mood: Mood;
  /** 0..1 */
  strength: number;
  /** 0..1: how loud, or with a recorded voice its volume at this moment. Without a line it opens the jaw by itself. */
  speaking: number;
  line?: Line;
  /** What the eyes rest on, in the world. Without it they wander a little. */
  look?: THREE.Vector3;
  /** 0..1, 1 is shut. Comes on top of the blinking that the face does by itself. */
  blink: number;
}

export const calmly = (): Expression => ({ mood: 'calm', strength: 1, speaking: 0, blink: 0 });

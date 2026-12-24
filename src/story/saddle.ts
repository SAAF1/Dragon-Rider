import * as THREE from 'three/webgpu';
import type { Expression } from '../characters/expression';
import type { Rider } from '../characters/rider';
import type { Shot } from '../play/director';
import { beside } from './film';
import { HEARS } from './moods';
import type { Talk } from './talk';

/** Seconds that a face keeps what it felt after the last word. */
const KEEPS = 2.5;

/** The faces of those in the saddle while lines are spoken: whoever speaks feels and says it, and the others hear it a moment later. */
export class SaddleFaces {
  private since = 0;

  /** riders: who is in the air, by the name under which they speak. */
  update(riders: Readonly<Record<string, Rider | undefined>>, talk: Talk, dt: number): void {
    const { cue, line } = talk;
    this.since = cue ? 0 : this.since + dt;
    for (const [name, rider] of Object.entries(riders)) if (rider) this.show(rider.expression, name, rider, talk, cue, line);
  }

  private show(face: Expression, name: string, rider: Rider, talk: Talk, cue: Talk['cue'], line: Talk['line']): void {
    const speaks = cue?.who === name;
    face.speaking = speaks ? talk.loud : 0;
    face.line = speaks && line ? { text: line.text, seconds: line.spoken, at: talk.t } : undefined;
    face.look = rider.glance;
    if (speaks) [face.mood, face.strength] = [cue.mood, cue.strength];
    // Words land when most of them have been heard
    else if (cue?.text && (talk.part === 'after' || (talk.part === 'line' && talk.t > cue.spoken * 0.6))) [face.mood, face.strength] = HEARS[cue.mood];
    else if (!cue && this.since > KEEPS) face.strength = Math.max(face.strength - 0.01, 0);
  }
}

/**
 * Head and shoulders of somebody in the saddle. A grown dragon's horns stand as high as its rider, so the camera is close by and beside them, or above the
 * horns where the wings beat hard. body: how the dragon lies in the air, for flights with turns: the camera leans over with it, or a raised wing would cover all.
 * side: 1 looks from its right. at: where the dragon is drawn. The camera goes along with that, or it would tremble from this near.
 */
export function inSaddle(
  at: () => THREE.Vector3, heading: () => number, face: () => THREE.Vector3, side: 1 | -1, fov: number, ahead = 1.25, up = 0.16, aside = 2.5, body?: () => THREE.Quaternion,
): Shot {
  const lies = () => (body ? body().clone() : new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading()));
  // Where the face is above the dragon. A dragon that has only now been put somewhere else has not brought its rider along yet
  let seat = new THREE.Vector3(), found = false;
  return {
    from(t) {
      if (!found) { seat = face().sub(at()).applyQuaternion(lies().invert()); found = seat.length() < 6; }
      return new THREE.Vector3(side * (t * 0.03 - aside), up, ahead).add(seat).applyQuaternion(lies()).add(at());
    },
    at: () => beside(face(), heading(), 0, -0.12, 0.12), fov,
  };
}

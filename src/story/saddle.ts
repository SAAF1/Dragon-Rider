import type { Expression } from '../characters/expression';
import type { Rider } from '../characters/rider';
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

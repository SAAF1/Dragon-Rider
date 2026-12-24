import { PLACEHOLDER } from '../src/core/copy';
import { MOODS, type Mood } from '../src/characters/expression';
import { GESTURES, parseId, SHOTS, SPEAKERS, THINGS, VOICES, type Directed, type Direction, type Gesture, type ShotName, type Table, type Voice } from '../src/story/talk';

/** Characters in one subtitle. */
const LONGEST = 90;
const FIELDS: Readonly<Record<keyof Direction, (value: unknown) => boolean>> = {
  to: (v) => isTarget(v), look: (v) => isTarget(v), on: (v) => SPEAKERS.includes(v as string),
  mood: (v) => MOODS.includes(v as Mood), voice: (v) => VOICES.includes(v as Voice), gesture: (v) => GESTURES.includes(v as Gesture), shot: (v) => SHOTS.includes(v as ShotName),
  before: (v) => isSeconds(v), after: (v) => isSeconds(v), overlap: (v) => typeof v === 'boolean', does: (v) => typeof v === 'string',
};
const isTarget = (v: unknown) => SPEAKERS.includes(v as string) || THINGS.includes(v as (typeof THINGS)[number]);
const isSeconds = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 12;

/** What is wrong with the lines or with the directions, in words, for the tests. */
export function faults(table: Table, directed: Directed): string[] {
  const found: string[] = [];
  for (const [scene, said] of Object.entries(table)) {
    for (const [id, text] of Object.entries(said)) {
      const at = parseId(id);
      if (!at) found.push(`${scene}.${id}: a key is a number, perhaps a letter, and a speaker, such as 03a_kael`);
      else if (!SPEAKERS.includes(at.who)) found.push(`${scene}.${id}: nobody in names is called ${at.who}`);
      if (text.length > LONGEST && !PLACEHOLDER.test(text)) found.push(`${scene}.${id}: ${text.length} characters, at most ${LONGEST}`);
    }
  }
  for (const [scene, cues] of Object.entries(directed)) {
    if (scene === '_meta') continue;
    if (!(scene in table)) found.push(`direction ${scene}: there is no such scene`);
    for (const [id, fields] of Object.entries(cues)) {
      if (id === '_scene') continue;
      const at = parseId(id);
      if (!at || !SPEAKERS.includes(at.who)) { found.push(`direction ${scene}.${id}: not a key`); continue; }
      if (!(id in (table[scene] ?? {})) && !('does' in (fields as object)) && at.who !== 'vael') found.push(`direction ${scene}.${id}: no such line, and nothing that is done`);
      for (const [field, value] of Object.entries(fields as object)) {
        const good = FIELDS[field as keyof Direction];
        if (!good) found.push(`direction ${scene}.${id}: unknown field ${field}`);
        else if (!good(value)) found.push(`direction ${scene}.${id}: ${field} cannot be ${JSON.stringify(value)}`);
      }
    }
  }
  return found;
}

import type { CopyKey } from '../core/copy';
import type { Shot as Picture } from '../play/director';
import type { Step } from './runner';
import type { Stage } from './stage';
import type { Shot } from './stormStage';

const now = <T>(value: T | ((t: number) => T), t: number): T => (typeof value === 'function' ? (value as (t: number) => T)(t) : value);

/**
 * People talk while they fly through Act IV, and the camera goes from face to face. shots: by the number of the line, or of Vael's answer, as in talk() of
 * film.ts; a line without one keeps the last picture. fly: who steers meanwhile. leave: seconds in which the camera goes back to the player afterwards;
 * without it the next step has to take the picture over.
 */
export function aloft(say: readonly CopyKey[], shots: Readonly<Record<string, (w: Stage) => Picture>>, fly: (w: Stage) => NonNullable<Shot['fly']>, leave = 0, rest: Partial<Step<Stage>> = {}): Step<Stage> {
  let seen = -1, last: Picture | undefined, left = false;
  const film = (w: Stage, picture: Picture, from: number, seconds: number, out = 0) => w.storm!.film({
    seconds, out, fov: now(picture.fov ?? 34, 0), fly: fly(w),
    pose: (t, eye, at) => { eye.copy(now(picture.from, t + from)); at.copy(now(picture.at, t + from)); },
  });
  let began = 0;
  return {
    say,
    ...rest,
    enter(w) {
      seen = -1;
      last = undefined;
      left = false;
      rest.enter?.(w);
    },
    update(w, dt, t) {
      const { cue, count, part, t: into } = w.hud.talk;
      // On the breath before the words
      if (cue && count !== seen && (part !== 'before' || into > cue.before - 0.15)) {
        seen = count;
        const picture = shots[cue.id]?.(w);
        if (picture) { film(w, last = picture, 0, 60); began = t; }
      }
      if (last && !left && leave && t > 0.6 && !w.hud.speaking) { left = true; film(w, last, t - began, leave, leave); }
      rest.update?.(w, dt, t);
    },
    until: (w, t) => t > 0.6 && !w.hud.speaking && (rest.until?.(w, t) ?? true),
  };
}

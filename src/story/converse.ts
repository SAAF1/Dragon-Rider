import type { CopyKey } from '../core/copy';
import type { Filming } from './performance';
import type { Step } from './runner';
import type { Stage } from './stage';

/** A step in which people talk and the camera films them, until everything has been said. Vael may still be answering then. */
export function converse(say: readonly CopyKey[], filming: (w: Stage) => Filming = () => ({}), rest: Partial<Step<Stage>> = {}): Step<Stage> {
  return {
    say,
    ...rest,
    enter(w) {
      rest.enter?.(w);
      w.performance.film(filming(w));
    },
    until: (w, t) => t > 0.4 && !w.hud.speaking && !w.performance.busy && (rest.until?.(w, t) ?? true),
  };
}

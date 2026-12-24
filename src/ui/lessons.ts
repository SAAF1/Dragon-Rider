/** What the player has done at least once, so that it need not be explained again. Kept in the browser. */
const KEY = 'dragonsky.learnt';
let learnt: Set<string> | undefined;

function all(): Set<string> {
  if (learnt) return learnt;
  let saved = '';
  try {
    saved = localStorage.getItem(KEY) ?? '';
  } catch {
    // Storage blocked: the lessons come again.
  }
  return learnt = new Set(saved.split(',').filter(Boolean));
}

export const knows = (id: string): boolean => all().has(id);
export function learn(id: string): void {
  if (knows(id)) return;
  all().add(id);
  try {
    localStorage.setItem(KEY, [...all()].join());
  } catch {
    // As above.
  }
}

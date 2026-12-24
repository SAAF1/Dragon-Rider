/** Where the player is in the story. scene may name one that is not built yet. */
export interface Progress { scene: string }

const KEY = 'dragonsky.story';

/** undefined: no save. null: a save that cannot be read. */
export function parseProgress(raw: string | null): Progress | null | undefined {
  if (raw === null) return undefined;
  try {
    const { scene } = JSON.parse(raw) as Partial<Progress>;
    return typeof scene === 'string' && /^a\d_\w+$/.test(scene) ? { scene } : null;
  } catch {
    return null;
  }
}

export function loadProgress(): Progress | null | undefined {
  try {
    return parseProgress(localStorage.getItem(KEY));
  } catch {
    return undefined; // Storage can be blocked in private windows.
  }
}

export function saveProgress(progress: Progress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(progress));
  } catch {
    // Storage blocked: the story lasts for this visit only.
  }
}

export const QUALITIES = ['performance', 'balanced', 'cinematic'] as const;
export type Quality = (typeof QUALITIES)[number];

/** Upper limit on device pixel ratio per tier, from docs/ASSET_PIPELINE_GUIDE.md. */
export const DPR_CAP: Record<Quality, number> = { performance: 1, balanced: 1.5, cinematic: 2 };
export const SHADOW_SIZE: Record<Quality, number> = { performance: 1024, balanced: 2048, cinematic: 4096 };

export interface Settings {
  quality: Quality;
  invertPitch: boolean;
}

export const DEFAULTS: Settings = { quality: 'balanced', invertPitch: false };
const KEY = 'dragonsky.settings';

/** Accepts anything, including damaged or outdated saves, and returns valid settings. */
export function parseSettings(raw: string | null): Settings {
  let data: Partial<Settings> | null = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    // Damaged save: fall through to the defaults.
  }
  return {
    quality: QUALITIES.includes(data?.quality as Quality) ? (data!.quality as Quality) : DEFAULTS.quality,
    invertPitch: typeof data?.invertPitch === 'boolean' ? data.invertPitch : DEFAULTS.invertPitch,
  };
}

export function loadSettings(): Settings {
  try {
    return parseSettings(localStorage.getItem(KEY));
  } catch {
    return { ...DEFAULTS }; // Storage can be blocked in private windows.
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Storage blocked: settings last for this visit only.
  }
}

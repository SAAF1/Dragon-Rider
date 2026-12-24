export const QUALITIES = ['performance', 'balanced', 'cinematic'] as const;
export type Quality = (typeof QUALITIES)[number];

/** Upper limit on device pixel ratio per tier, from docs/ASSET_PIPELINE_GUIDE.md. */
export const DPR_CAP: Record<Quality, number> = { performance: 1, balanced: 1.5, cinematic: 2 };
export const SHADOW_SIZE: Record<Quality, number> = { performance: 1024, balanced: 2048, cinematic: 4096 };

/**
 * Grass and moss blades. triangles: most in view at once. reach: how far out they grow, where 1 is 190 m for the broadest.
 * density: clumps on a square metre, where 1 is 13 of grass and 150 of moss. Everything in view shares the picture's 650k triangles.
 */
export const GRASS: Record<Quality, { triangles: number; reach: number; density: number }> = {
  performance: { triangles: 30_000, reach: 0.75, density: 0.75 },
  balanced: { triangles: 50_000, reach: 1, density: 1 },
  cinematic: { triangles: 62_000, reach: 1.25, density: 1.2 },
};

/** Slider positions from 0 to 1. */
export interface Volumes { music: number; effects: number; ambience: number }

export interface Settings {
  quality: Quality;
  invertPitch: boolean;
  volumes: Volumes;
  /** How far the mouse turns the view, where 1 is as made. */
  sensitivity: number;
  /** How large all text is drawn, as a share of its normal size. */
  textSize: number;
  /** Less motion. undefined: as the computer is set. */
  calm?: boolean | undefined;
  /** Keys that the player has changed, by action. See bindKeys in play/controls.ts. */
  keys: Record<string, string[]>;
}

export const SENSITIVITY = { least: 0.2, most: 3, step: 0.1 } as const;
export const TEXT_SIZES = [1, 1.2, 1.4] as const;

export const DEFAULTS: Settings = { quality: 'balanced', invertPitch: false, volumes: { music: 0.7, effects: 0.9, ambience: 0.85 }, sensitivity: 1, textSize: 1, keys: {} };
const KEY = 'dragonsky.settings';

/** Accepts anything, including damaged or outdated saves, and returns valid settings. */
export function parseSettings(raw: string | null): Settings {
  let data: Partial<Settings> | null = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    // Damaged save: fall through to the defaults.
  }
  const volume = (bus: keyof Volumes) => {
    const saved: unknown = data?.volumes?.[bus];
    return typeof saved === 'number' && saved >= 0 && saved <= 1 ? saved : DEFAULTS.volumes[bus];
  };
  return {
    quality: QUALITIES.includes(data?.quality as Quality) ? (data!.quality as Quality) : DEFAULTS.quality,
    invertPitch: typeof data?.invertPitch === 'boolean' ? data.invertPitch : DEFAULTS.invertPitch,
    volumes: { music: volume('music'), effects: volume('effects'), ambience: volume('ambience') },
    sensitivity: typeof data?.sensitivity === 'number' && data.sensitivity >= SENSITIVITY.least && data.sensitivity <= SENSITIVITY.most ? data.sensitivity : DEFAULTS.sensitivity,
    textSize: (TEXT_SIZES as readonly unknown[]).includes(data?.textSize) ? data!.textSize! : DEFAULTS.textSize,
    ...(typeof data?.calm === 'boolean' && { calm: data.calm }),
    keys: Object.fromEntries(Object.entries(data?.keys ?? {}).filter(([, codes]) => Array.isArray(codes) && codes.length > 0 && codes.every((code) => typeof code === 'string'))),
  };
}

export function loadSettings(): Settings {
  try {
    return parseSettings(localStorage.getItem(KEY));
  } catch {
    return parseSettings(null); // Storage can be blocked in private windows.
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Storage blocked: settings last for this visit only.
  }
}

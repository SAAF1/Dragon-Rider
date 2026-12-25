export const QUALITIES = ['performance', 'balanced', 'cinematic', 'ultra'] as const;
export type Quality = (typeof QUALITIES)[number];

/** Upper limit on device pixel ratio per tier, from docs/ASSET_PIPELINE_GUIDE.md. */
export const DPR_CAP: Record<Quality, number> = { performance: 1, balanced: 1.5, cinematic: 2, ultra: 2 };
/** Pixels that ultra may draw when it draws more than the screen shows: as many as a 4K screen has. */
const FINEST = 3840 * 2160;
/**
 * Pixels per point of the screen to start from. Ultra draws more than a plain desktop screen shows and shrinks the picture, so that edges and
 * leaves get calm. points: how many points the window has.
 */
export const pixelsPerPoint = (quality: Quality, screen: number, points: number): number =>
  Math.min(quality === 'ultra' ? Math.max(screen, Math.min(1.4, Math.sqrt(FINEST / points))) : screen, DPR_CAP[quality]);
export const SHADOW_SIZE: Record<Quality, number> = { performance: 1024, balanced: 2048, cinematic: 4096, ultra: 8192 };
/** Triangles in one picture, shadows included, above which grass and rock thin out. The first three are for a laptop, ultra for a gaming computer. */
export const TRIANGLES: Record<Quality, number> = { performance: 615_000, balanced: 615_000, cinematic: 615_000, ultra: 3_000_000 };
/** How much further off than made the finer models stay in use. */
export const FINE_REACH: Record<Quality, number> = { performance: 1, balanced: 1, cinematic: 1, ultra: 2.6 };
/** Milliseconds per picture above which the game draws fewer pixels, and below which it dares to draw more. */
export const PACE: Record<Quality, { heavy: number; light: number }> = {
  performance: { heavy: 24, light: 17.6 }, balanced: { heavy: 24, light: 17.6 }, cinematic: { heavy: 24, light: 17.6 }, ultra: { heavy: 18.5, light: 12.5 },
};

/**
 * Grass and moss blades. triangles: most in view at once. reach: how far out they grow, where 1 is 190 m for the broadest.
 * density: clumps on a square metre, where 1 is 13 of grass and 150 of moss. Everything in view shares the picture's TRIANGLES.
 * stalks: clumps of tall grass gone to seed on a square metre, where the meadow is left alone. wild: how much further off than made flowers, ferns,
 * heather, stones and fallen leaves grow, and trees and bushes keep their real shape.
 */
export const GRASS: Record<Quality, { triangles: number; reach: number; density: number; stalks: number; wild: number }> = {
  performance: { triangles: 30_000, reach: 0.75, density: 0.75, stalks: 0, wild: 1 },
  balanced: { triangles: 50_000, reach: 1, density: 1, stalks: 0, wild: 1 },
  cinematic: { triangles: 62_000, reach: 1.25, density: 1.2, stalks: 0, wild: 1 },
  ultra: { triangles: 1_000_000, reach: 2, density: 2.2, stalks: 2.8, wild: 2.4 },
};

/** How finely rock near the camera is rebuilt, see world/closeRock.ts. */
export interface RockDetail {
  /** Longest edge of a triangle, in metres, beside the camera and at each step further out. */
  edges: readonly [number, number, number, number];
  /** Metres at which each step takes over from the one before, and at which it ends. */
  handOver: readonly [number, number, number];
  reach: number;
  /** Corners that there is room for in all, and that one cell may have at each step. */
  room: number;
  cell: readonly [number, number, number, number];
  /** Milliseconds of building in one picture. */
  patience: number;
}
const LAPTOP_ROCK: RockDetail = { edges: [0.2, 0.45, 1, 1.9], handOver: [3.5, 22, 52], reach: 125, room: 108_000, cell: [7000, 2600, 2600, 2600], patience: 2 };
export const ROCK: Record<Quality, RockDetail> = {
  performance: LAPTOP_ROCK, balanced: LAPTOP_ROCK, cinematic: LAPTOP_ROCK,
  ultra: { edges: [0.1, 0.22, 0.5, 1], handOver: [6, 40, 100], reach: 230, room: 640_000, cell: [24_000, 12_000, 6000, 3600], patience: 5 },
};

/** Fire, spray, sparks, straw and what warm air carries. share: how many of them, where 1 is as made. reach: from how much further away they are seen. falls: great waterfalls that throw up spray at once. */
export const SMALL_THINGS: Record<Quality, { share: number; reach: number; falls: number }> = {
  performance: { share: 0.6, reach: 1, falls: 2 }, balanced: { share: 0.85, reach: 1, falls: 2 }, cinematic: { share: 1, reach: 1, falls: 2 }, ultra: { share: 1.8, reach: 1.7, falls: 4 },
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

/**
 * The setting to begin with, from the name of the graphics card. Ultra for the big desktop cards of the last years, cinematic for other strong ones,
 * balanced for everything else. The picture still gets coarser by itself where that was too hopeful.
 */
export function suggested(card: string): Quality {
  const laptop = /laptop|mobile|max-q/i.test(card);
  const [, series = 0, step = 0] = (/RTX\s*(\d)0(\d)0/i.exec(card) ?? []).map(Number);
  if (series) return !laptop && (series >= 4 ? step >= 7 : series === 3 && step >= 9) ? 'ultra' : series >= 3 && step >= 6 ? 'cinematic' : 'balanced';
  const radeon = Number(/RX\s*(\d{4})/i.exec(card)?.[1] ?? 0);
  if (radeon) return !laptop && (radeon >= 9070 || (radeon >= 7800 && radeon < 8000) || radeon === 6950) ? 'ultra' : radeon >= 6700 ? 'cinematic' : 'balanced';
  return /Apple M\d+ (Max|Ultra)/i.test(card) ? 'cinematic' : 'balanced';
}

/** What the browser tells about the graphics card. */
function cardName(): string {
  const gl = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' }), info = gl?.getExtension('WEBGL_debug_renderer_info');
  const name = info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return name;
}

export function loadSettings(): Settings {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    // Storage can be blocked in private windows.
  }
  const settings = parseSettings(saved);
  if (!saved) settings.quality = suggested(cardName());
  return settings;
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Storage blocked: settings last for this visit only.
  }
}

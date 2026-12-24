import spec from '../../art_bible/art_bible_spec.json';

export type LookName = keyof typeof spec.looks;

/** The hour and the weather. Everything the light does follows from these numbers, so any two moods can melt into each other. */
export interface Mood {
  /** Degrees of the sun above the horizon. */
  height: number;
  /** Dust and moisture in the air of the whole sky: 1 clear, 10 thick. */
  haze: number;
  /** Share of the sky that the high clouds fill. */
  cover: number;
  /** How much of the sun an even layer of cloud takes away, and how dark that cloud is. */
  veil: number;
  storm: number;
  /** Thickness of the mist between things, per metre. */
  mist: number;
  /** Roughness of the sea, 0..1. */
  swell: number;
  /** Stops brighter or darker than the eye would choose for itself. */
  key: number;
}

const from = (name: LookName, rest: Omit<Mood, 'height' | 'cover' | 'mist'> & Partial<Mood>): Mood => {
  const look = spec.looks[name];
  return { height: look.sun_elevation_deg, cover: look.cloud_cover, mist: look.fog_density, ...rest };
};

export const MOODS: Record<LookName, Mood> = {
  golden_clouds: from('golden_clouds', { haze: 3, cover: 0.78, veil: 0.16, storm: 0.1, swell: 0.75, key: 0 }),
  overcast_canyon: from('overcast_canyon', { haze: 4, veil: 0.72, storm: 0.25, swell: 1, key: -0.1 }),
  storm_crown: from('storm_crown', { haze: 2.2, cover: 0.93, veil: 0.5, storm: 0.9, swell: 1, key: -1.45 }),
  arches_golden: from('arches_golden', { haze: 5, cover: 0.62, veil: 0.12, storm: 0, swell: 0.6, key: 0.1 }),
  skarhold_dusk: from('skarhold_dusk', { haze: 2.5, cover: 0.78, veil: 0.2, storm: 0.1, swell: 0.7, key: -0.2 }),
  academy_gold: from('academy_gold', { haze: 4, cover: 0.6, veil: 0.1, storm: 0, swell: 0.6, key: 0.1 }),
};

export function blend(a: Mood, b: Mood, share: number): Mood {
  const out = { ...a };
  for (const key of Object.keys(a) as (keyof Mood)[]) out[key] = a[key] + (b[key] - a[key]) * share;
  return out;
}

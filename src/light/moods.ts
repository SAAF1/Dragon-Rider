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
  /** How closed the sea of cloud is that lies below the islands: 0.5 loose heaps, 1 without a gap. */
  low: number;
  /** How much of the sun an even layer of cloud takes away, and how dark that cloud is. */
  veil: number;
  storm: number;
  /** Thickness of the mist between things, per metre. */
  mist: number;
  /** Roughness of the sea, 0..1. */
  swell: number;
  /** Stops brighter or darker than the eye would choose for itself. */
  key: number;
  /** How far thunderheads have risen round the Storm Crown, 0..1. */
  tempest?: number;
}

const from = (name: LookName, rest: Omit<Mood, 'height' | 'cover' | 'mist'> & Partial<Mood>): Mood => {
  const look = spec.looks[name];
  return { height: look.sun_elevation_deg, cover: look.cloud_cover, mist: look.fog_density, ...rest };
};

export const MOODS: Record<LookName, Mood> = {
  golden_clouds: from('golden_clouds', { haze: 3, cover: 0.66, low: 0.74, veil: 0.16, storm: 0.1, swell: 0.75, key: 0 }),
  overcast_canyon: from('overcast_canyon', { haze: 4, low: 0.7, veil: 0.72, storm: 0.25, swell: 1, key: -0.1 }),
  // The sun is gone: charcoal and indigo, and all warmth comes from the beacon. Thunderheads stand all round it
  storm_crown: from('storm_crown', { height: -7, haze: 0.7, cover: 0.9, low: 1.2, veil: 0.08, storm: 0.9, mist: 0.00004, swell: 1.35, key: -1, tempest: 1 }),
  arches_golden: from('arches_golden', { haze: 5, cover: 0.46, low: 0.78, veil: 0.12, storm: 0, swell: 0.6, key: 0.1 }),
  skarhold_dusk: from('skarhold_dusk', { haze: 2.5, cover: 0.66, low: 0.74, veil: 0.2, storm: 0.1, swell: 0.7, key: -0.2 }),
  academy_gold: from('academy_gold', { haze: 4, cover: 0.36, low: 1, veil: 0.1, storm: 0, swell: 0.6, key: 0.1 }),
};

/** Light that scenes ask for through Weather.take, after Gemini's cues in MSG-026. */
export const STORY_MOODS = {
  /** Late morning over Skarhold's lower deck. */
  hum: { ...MOODS.golden_clouds, height: 16, veil: 0.1, mist: 0.00012, key: 0.05 },
  /** Afternoon under the sea arch. */
  nest: { ...MOODS.arches_golden, height: 13, veil: 0.2, mist: 0.0003, key: -0.15 },
  /** The same place while the sun sinks towards a bank of cloud. */
  gathering: { ...MOODS.arches_golden, height: 8, haze: 4.5, cover: 0.65, low: 0.8, veil: 0.36, storm: 0.16, mist: 0.0007, key: -0.4 },
  /** Dusk, with mist creeping in from the sea. */
  ambush: { height: 4, haze: 4, cover: 0.85, low: 0.85, veil: 0.55, storm: 0.35, mist: 0.0012, swell: 0.85, key: -0.8 },
  /** Before the hatching: a storm sulks outside the falls. */
  hatching: { height: 9, haze: 2, cover: 0.95, low: 0.95, veil: 0.8, storm: 0.44, mist: 0.0007, swell: 0.9, key: -0.9 },
  /** The sun breaks through as the shell opens. */
  hatched: { height: 9, haze: 4, cover: 0.6, low: 0.6, veil: 0.1, storm: 0.1, mist: 0.0007, swell: 0.6, key: -0.35 },
  /** The far north's blue hour: no true night, but dark enough for lanterns. */
  village_evening: { height: -7, haze: 1.2, cover: 0.4, low: 0.6, veil: 0.16, storm: 0.1, mist: 0.0007, swell: 0.5, key: -1.35 },
  /** The smoke has blown off: a low clear sun from the side, on the faces of those who stood together. */
  after_raid: { height: 5, haze: 2.5, cover: 0.45, low: 0.45, veil: 0.05, storm: 0, mist: 0.0002, swell: 0.6, key: 0.15 },
  /** Blue hour with mist on the water: dark enough for lantern beams, light enough to see the rock that hides one. */
  night_hunt: { height: -5, haze: 1.2, cover: 0.4, low: 0.6, veil: 0.16, storm: 0.1, mist: 0.0005, swell: 0.5, key: -1 },
  /** Four days of growing up in the glade: clear morning, bright noon, gold before evening, and the last red. */
  glade_morning: { height: 12, haze: 2, cover: 0.35, low: 0.35, veil: 0.05, storm: 0, mist: 0.0003, swell: 0.5, key: 0.35 },
  glade_noon: { height: 28, haze: 1, cover: 0.45, low: 0.4, veil: 0.05, storm: 0, mist: 0.0001, swell: 0.5, key: 0.2 },
  glade_gold: { height: 7, haze: 3, cover: 0.5, low: 0.45, veil: 0.05, storm: 0, mist: 0.0003, swell: 0.6, key: 0.3 },
  glade_dusk: { height: 4, haze: 3.5, cover: 0.55, low: 0.5, veil: 0.05, storm: 0, mist: 0.0003, swell: 0.6, key: 0.25 },
  /** Smoke and fire over the village in the last light. */
  raid: { height: 2, haze: 5, cover: 0.72, low: 0.72, veil: 0.3, storm: 0.3, mist: 0.0004, swell: 0.9, key: -0.25 },
  /** Plate 26: copper light from the very edge of the world. */
  first_flight: { height: 3.5, haze: 3.5, cover: 0.62, low: 0.62, veil: 0.08, storm: 0.05, mist: 0.00016, swell: 0.6, key: -0.2 },
} satisfies Record<string, Mood>;

export function blend(a: Mood, b: Mood, share: number): Mood {
  const out = { ...a };
  for (const key of Object.keys(a) as Exclude<keyof Mood, 'tempest'>[]) out[key] = a[key] + (b[key] - a[key]) * share;
  out.tempest = (a.tempest ?? 0) + ((b.tempest ?? 0) - (a.tempest ?? 0)) * share;
  return out;
}

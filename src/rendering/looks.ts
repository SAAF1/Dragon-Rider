import spec from '../../art_bible/art_bible_spec.json';

export type LookName = keyof typeof spec.looks;
type Swatch = keyof typeof spec.swatches;

/** Which measured plate colours drive each part of a look. */
const COLOURS: Record<LookName, { zenith: Swatch; horizon: Swatch; glow: Swatch; sea: Swatch; cloud: Swatch }> = {
  golden_clouds: { zenith: 'sky_day_zenith', horizon: 'sky_golden_horizon', glow: 'cloud_golden', sea: 'sea_skarhold', cloud: 'cloud_sunlit' },
  overcast_canyon: { zenith: 'combat_sky', horizon: 'sky_overcast', glow: 'sky_overcast', sea: 'sea_overcast', cloud: 'sky_overcast' },
  storm_crown: { zenith: 'storm_sky_zenith', horizon: 'storm_sky_horizon', glow: 'beacon_fire', sea: 'sea_overcast', cloud: 'storm_cloud_lit' },
  arches_golden: { zenith: 'sky_day_zenith', horizon: 'cloud_golden', glow: 'cloud_golden', sea: 'sea_skarhold', cloud: 'cloud_golden' },
  skarhold_dusk: { zenith: 'sky_day_zenith', horizon: 'sky_golden_horizon', glow: 'cloud_golden', sea: 'sea_skarhold', cloud: 'cloud_sunlit' },
  academy_gold: { zenith: 'sky_day_zenith', horizon: 'sky_golden_horizon', glow: 'cloud_golden', sea: 'sea_skarhold', cloud: 'cloud_golden' },
};

export const swatch = (name: Swatch): string => spec.swatches[name].hex;

export function getLook(name: LookName) {
  const c = COLOURS[name];
  return {
    ...spec.looks[name],
    zenith: swatch(c.zenith),
    horizon: swatch(c.horizon),
    glow: swatch(c.glow),
    sea: swatch(c.sea),
    cloud: swatch(c.cloud),
  };
}

import type { CopyKey } from '../core/copy';

export type ZoneId = 'cloudsea' | 'skarhold' | 'arches' | 'academy' | 'crown';

/** Zone layout in metres, y up. Altitudes follow docs/WORLD_AND_STORY_BIBLE.md section 2. */
export const ZONES: Record<ZoneId, { label: CopyKey; centre: [number, number]; altitude: [number, number]; view: string }> = {
  cloudsea: { label: 'hud.altitude_cloudsea', centre: [0, 1600], altitude: [0, 400], view: '01_cloud_bank' },
  skarhold: { label: 'hud.altitude_skarhold', centre: [-1500, 300], altitude: [250, 850], view: '06_viking_village' },
  arches: { label: 'hud.altitude_arches', centre: [900, -200], altitude: [600, 1500], view: '05_pandora_arches' },
  academy: { label: 'hud.altitude_academy', centre: [1500, -1900], altitude: [1400, 1900], view: '08_academy_vista' },
  crown: { label: 'hud.altitude_crown', centre: [-1000, -2300], altitude: [1900, 2500], view: '11_storm_crown' },
};

export const WORLD_SIZE = 6000;
export const CLOUD_DECK_ALTITUDE = 620;
export const HIGH_DECK_ALTITUDE = 1420;
export const CROWN_DECK_ALTITUDE = 1980;

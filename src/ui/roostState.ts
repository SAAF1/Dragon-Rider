import type { Gear } from '../characters/rider';
import type { CopyKey } from '../core/copy';
import { PRICES } from '../play/gear';
import { marksOf, type Progress } from '../story/save';

/**
 * What the roost screens show, and what they ask for. The rules are in play/gear.ts and story/save.ts: roostOf() reads them, and the screen draws
 * itself again from what fit() returns.
 */
export interface GearState {
  /** Price in Wind-Marks. */
  cost: number;
  /** locked: the armory is not open yet. costly: too few marks. open: can be bolted on now. fitted: Vael wears it. */
  state: 'locked' | 'costly' | 'open' | 'fitted';
}
export interface RoostState {
  marks: number;
  gear: Record<Gear, GearState>;
  /** Vael's stage: 0 hatchling, 1 scout, 2 soarer, 3 storm-forged. */
  tier: 0 | 1 | 2 | 3;
  /** Meals so far and wanted, while Vael is still growing up. */
  fed?: { now: number; wanted: number };
  /** Entries of the field log that the player has met, oldest first. */
  journal: readonly JournalId[];
}
export interface RoostHost {
  state(): RoostState;
  /** The player bolts something on. Returns how things stand afterwards. */
  fit(gear: Gear): RoostState;
  /** Something is looked at: show it on Vael, or undefined for only what Vael really wears. */
  preview(gear: Gear | undefined): void;
}

/** All scenes in the order they are played, as in docs/STORY_SCRIPT.md, and what the player meets in each. */
const MET = {
  a1_hum: ['kael'], a1_nest: ['lumen_arches'], a1_defend: ['crag_lynx'], a1_hatch: [],
  a2_tithe: ['vael', 'halvard', 'skarhold_tithe'], a2_first_catch: ['cloudsea', 'silverfin'], a2_growing: [], a2_lanterns: ['glimmer_ray'], a2_first_flight: [], a2_raid: ['crimson_drake'], a2_horn: [],
  a3_ascent: ['aether_ring_creed'], a3_welcome: ['soren', 'astrid', 'cinder_bloods'], a3_trials: [], a3_armory: [], a3_spar: [], a3_awakening: [],
  a4_maelstrom: ['vael_lineage', 'storm_crown', 'wind_beacons'], a4_beacon_1: [], a4_beacon_2: [], a4_beacon_3: [], a4_apex: [], a4_ignis: ['ignis_maw'], a4_dawn: [], a4_open_sky: [],
} as const satisfies Record<string, readonly string[]>;
export type JournalId = (typeof MET)[keyof typeof MET][number];
const ORDER = Object.keys(MET) as (keyof typeof MET)[];
/** How far along a scene is, or -1 for no scene at all. */
export const sceneIndex = (scene: string | undefined): number => ORDER.indexOf(scene as keyof typeof MET);
/** A dragon to come home to is there once the egg has hatched. */
export const hasRoost = (scene: string | undefined): boolean => sceneIndex(scene) >= sceneIndex('a2_tithe');

/** The three entries that were written first stand apart from the others in content/copy.json. */
export const journalText = (id: JournalId): CopyKey =>
  (id === 'vael_lineage' || id === 'skarhold_tithe' || id === 'aether_ring_creed' ? `codex.${id}` : `codex.entries.${id}`);

/** How things stand by the save. The armory opens when Soren has shown the trials. */
export function roostOf(save: Progress | undefined): RoostState {
  const at = sceneIndex(save?.scene), past = (id: keyof typeof MET) => at >= ORDER.indexOf(id), worn = save?.gear ?? [], marks = save ? marksOf(save) : 0;
  const gear = (piece: Gear): GearState => ({ cost: PRICES[piece], state: worn.includes(piece) ? 'fitted' : !past('a3_trials') ? 'locked' : marks >= PRICES[piece] ? 'open' : 'costly' });
  return {
    marks,
    gear: { saddle: gear('saddle'), fin: gear('fin'), winch: gear('winch') },
    // The first piece of gear marks the growth into a Thermal Soarer
    tier: past('a4_ignis') ? 3 : worn.length ? 2 : past('a2_first_flight') ? 1 : 0,
    journal: ORDER.slice(0, at + 1).flatMap((id) => MET[id] as readonly JournalId[]),
  };
}

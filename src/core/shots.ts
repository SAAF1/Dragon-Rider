import shotData from './shots.json';
import type { Placement } from '../dragon/dragon';
import type { LookName } from '../rendering/looks';
import type { ZoneId } from '../world/zones';

export interface View {
  id: string;
  zone: ZoneId;
  look: LookName;
  time: number;
  dragon?: Placement;
  camera: { position: [number, number, number]; target: [number, number, number]; fov: number };
}

/** Views whose subject exists at the current milestone. */
export const VIEWS = [...shotData.shots, ...shotData.extraViews].filter(
  (s) => s.availableFrom <= shotData.currentMilestone,
) as unknown as View[];

export const viewById = (id: string): View | undefined => VIEWS.find((v) => v.id === id);

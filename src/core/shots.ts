import shotData from './shots.json';
import type { Placement } from '../dragon/dragon';
import spec from '../../art_bible/art_bible_spec.json';
import type { LookName } from '../light/moods';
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

/** Degrees from the middle of the view to the sun, to one side, as on the view's plate. */
export const sunAside = (view: View): number => spec.looks[view.look].sun_azimuth_deg;

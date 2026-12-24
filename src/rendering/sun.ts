import * as THREE from 'three/webgpu';
import { shared } from '../light/shared';

/** The sun, shared by every shader that needs it. Atmosphere sets it for each look. */
export const SUN = {
  direction: shared(new THREE.Vector3(0, 1, 0)),
  /** Colour times intensity. */
  colour: shared(new THREE.Color()),
};

import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';

/** The sun, shared by every shader that needs it. Atmosphere sets it for each look. */
export const SUN = {
  direction: uniform(new THREE.Vector3(0, 1, 0)),
  /** Colour times intensity. */
  colour: uniform(new THREE.Color()),
};

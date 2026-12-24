import * as THREE from 'three/webgpu';
import { float, specularColor, specularColorBlended, specularF90, vec3 } from 'three/tsl';

/**
 * A standard material without the polish. three.js gives everything the 4% mirror of a smooth plastic sheet, and against
 * a bright sky that lays a grey veil over dark leaves. Real foliage is rough and full of gaps that swallow it.
 */
export class FoliageMaterial extends THREE.MeshStandardNodeMaterial {
  override setupSpecular(): void {
    super.setupSpecular();
    specularColor.assign(vec3(0.007));
    specularColorBlended.assign(vec3(0.007));
    specularF90.assign(float(0.12));
  }
}

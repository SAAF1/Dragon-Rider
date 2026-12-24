import * as THREE from 'three/webgpu';
import { float, specularColor, specularColorBlended, specularF90, vec3 } from 'three/tsl';
import { flicker } from '../rendering/steady';

/**
 * A standard material without the polish. three.js gives everything the 4% mirror of a smooth plastic sheet, and against
 * a bright sky that lays a grey veil over dark leaves. Real foliage is rough and full of gaps that swallow it.
 */
export class FoliageMaterial extends THREE.MeshStandardNodeMaterial {
  constructor(parameters: THREE.MeshStandardNodeMaterialParameters) {
    super(parameters);
    // Leaves too fine for one pixel are drawn in some pictures and left out of others, and Steady lays those over each other
    this.userData.cut = true;
    this.alphaTestNode = flicker().mul(0.6).add(0.12);
  }

  override setupSpecular(): void {
    super.setupSpecular();
    specularColor.assign(vec3(0.007));
    specularColorBlended.assign(vec3(0.007));
    specularF90.assign(float(0.12));
  }
}

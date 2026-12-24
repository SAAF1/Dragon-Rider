import * as THREE from 'three/webgpu';

/**
 * Keeps the picture within its triangles. When faces and dragons fill it, the grass thins and the cliffs further off get
 * simpler; when there is room again both grow back. While the camera runs on, all this goes too slowly to see. Only a cut
 * to another view changes it at once.
 */
const LEAST = 0.3;
/** Triangles that go when share falls from 1 to 0, roughly, as a share of all. */
const WORTH = 0.25;
/** Most that share may fall and grow in a second without a cut. */
const FALLS = 0.1, GROWS = 0.03;

const eye = new THREE.Vector3(Infinity, 0, 0), facing = new THREE.Quaternion();
let fresh = 0;

export const THRIFT = {
  /** Triangles in one picture that the player's setting allows. */
  most: 615_000,
  /** How much of their usual triangles grass and near rock may use, from LEAST to 1. */
  share: 1,
  /** Tell it what the last picture cost, how it was seen, and how many seconds it stood for. */
  spent(triangles: number, camera: THREE.Camera, seconds: number): void {
    fresh = eye.distanceTo(camera.position) > 25 || facing.angleTo(camera.quaternion) > 0.6 ? 2 : fresh - 1;
    eye.copy(camera.position);
    facing.copy(camera.quaternion);
    const { most } = this;
    if (triangles > most) {
      const wanted = Math.max(LEAST, this.share - (triangles - most * 0.96) / (most * WORTH));
      this.share = fresh > 0 ? wanted : Math.max(wanted, this.share - FALLS * seconds);
    } else if (triangles < most * 0.845) this.share = Math.min(1, this.share + GROWS * seconds);
  },
};

/** talk: people talk and their faces fill the picture, so what stands round them needs fewer shadows and less of the distance. Set once per picture.
 * cut: the picture has just jumped to another view, where nobody notices a pause of a few hundredths of a second. */
export const FILM = { talk: false, cut: false };

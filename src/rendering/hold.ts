import * as THREE from 'three/webgpu';

/**
 * What the graphics card holds, and when it lets go. three.js frees nothing by itself: what it made for a mesh stays, with the mesh, until somebody
 * says that the mesh has gone. Anything that takes meshes out of the world for good does it through retire().
 */

/**
 * For numbers that change while the game runs. Whoever changes them sets needsUpdate, and then they are sent once. Never DynamicDrawUsage: three.js sends
 * such numbers on every pass that draws them, changed or not, and all of them, whatever ranges were asked for before. The rock near the camera
 * alone came to 8 MB in each picture that way.
 */
export const OFTEN = THREE.StreamDrawUsage;

/** Take something out of the world for good, with its shapes. shapes: false if others still draw them. Materials are left alone, for they are mostly shared. */
export function retire(root: THREE.Object3D, { shapes = true } = {}): void {
  root.removeFromParent();
  root.traverse((node) => {
    const { geometry, isInstancedMesh } = node as THREE.InstancedMesh;
    if (!geometry) return;
    if (isInstancedMesh) (node as THREE.InstancedMesh).dispose();
    else (node as unknown as THREE.EventDispatcher<{ dispose: object }>).dispatchEvent({ type: 'dispose' });
    if (shapes) geometry.dispose();
  });
}

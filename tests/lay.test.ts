import * as THREE from 'three/webgpu';
import { expect, it } from 'vitest';
import { CloseRock, HEIGHTS } from '../src/world/closeRock';

function scene() {
  // A block with sharp edges, larger than one cell
  const geometry = new THREE.BoxGeometry(30, 30, 30), count = geometry.attributes.position!.count;
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const heights = Uint8Array.from({ length: HEIGHTS * HEIGHTS }, (_, i) => 128 + 90 * Math.sin(i / 37) * Math.sin(i / HEIGHTS / 9));
  const rock = { matrix: new THREE.Matrix4().setPosition(0, 50, 0), turn: [1, 0, 1], centre: new THREE.Vector3(0, 50, 0), radius: 26 };
  const close = new CloseRock([{ children: [{ geometry }], instances: [rock], closeMaterial: new THREE.MeshBasicMaterial() }] as never, heights, []);
  const camera = new THREE.PerspectiveCamera(60, 1.5, 0.1, 500);
  return { close, camera };
}

it('knows at every corner of near rock which way the finished surface looks', () => {
  const { close, camera } = scene();
  camera.position.set(0, 50, 20);
  camera.updateMatrixWorld();
  for (let i = 0; i < 400; i++) close.update(camera);
  const mesh = (close.children as THREE.Mesh[])[0]!, lay = mesh.geometry.getAttribute('lay'), index = mesh.geometry.index!;
  expect(mesh.geometry.drawRange.count).toBeGreaterThan(300);
  for (let i = 0; i < mesh.geometry.drawRange.count; i++) {
    const k = index.getX(i);
    expect(Math.hypot(lay.getX(k), lay.getY(k), lay.getZ(k))).toBeGreaterThan(0.6);
  }
});

it('leaves no open edge between cells of near rock that are cut differently', () => {
  const { close, camera } = scene();
  camera.position.set(0, 50, 17);
  camera.updateMatrixWorld();
  for (let i = 0; i < 400; i++) close.update(camera);
  const mesh = (close.children as THREE.Mesh[])[0]!, rise = mesh.geometry.getAttribute('rise'), index = mesh.geometry.index!;
  let skirts = 0;
  for (let i = 0; i < mesh.geometry.drawRange.count; i++) if (rise.getX(index.getX(i)) < -0.05) skirts++;
  expect(skirts).toBeGreaterThan(50);
  expect(skirts).toBeLessThan(mesh.geometry.drawRange.count * 0.25);
});

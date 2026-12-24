import * as THREE from 'three/webgpu';
import { attribute, float, texture, uv, vec4 } from 'three/tsl';
import { loadTexture } from '../../src/rendering/ktx2';
import { TREE_CARD, TREE_KINDS, TREE_SEED, treeShape, WOOD } from '../../src/world/terrainSprigs';

declare global {
  interface Window { treesDrawn?: boolean }
}

/** The four trees side by side, each filling one square, with their own shade and no other light. */
const SIDE = 1024;
const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: true, forceWebGL: true });
await renderer.init();
renderer.setClearColor(0, 0);
renderer.setSize(SIDE * TREE_KINDS.length, SIDE);
document.body.append(renderer.domElement);
const sheet = await loadTexture('terrain_sprigs');
const scene = new THREE.Scene();
const nature = attribute<'vec4'>('nature', 'vec4'), image = texture(sheet, uv());
const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, alphaTest: 0.45 });
const wood = nature.z.equal(WOOD);
material.colorNode = vec4(image.rgb.mul(wood.select(float(0.62), float(1))).mul(nature.y.pow(1.2)), 1);
material.opacityNode = wood.select(float(1), image.a);
TREE_KINDS.forEach((kind, i) => {
  const mesh = new THREE.Mesh(treeShape(kind, TREE_SEED[kind], false), material);
  mesh.position.x = (i + 0.5) * TREE_CARD.wide;
  scene.add(mesh);
});
const camera = new THREE.OrthographicCamera(0, TREE_CARD.wide * TREE_KINDS.length, TREE_CARD.tall, 0, -5, 5);
await renderer.compileAsync(scene, camera);
for (let i = 0; i < 2; i++) {
  renderer.render(scene, camera);
  await new Promise(requestAnimationFrame);
}
window.treesDrawn = true;

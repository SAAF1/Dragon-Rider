import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { rng } from './noise';
import { loadAsset, type Placement } from './assets';
import { formationPlacements, type Formation } from './terrainLayout';
import { RockLods, SHADOW_LAYER } from './terrainRocks';
import { grainTextures, loadTexture, rockMaterial, type Light } from './terrainMaterials';
import { PlantCards, type PlantRow } from './terrainPlants';
import { buildFalls, type Fall } from './terrainWater';
import type { WorldPart } from './index';

const data = import.meta.glob<string>('/assets/processed/terrain_*.json', { query: '?url', import: 'default', eager: true });

interface Dressing {
  plants: PlantRow[];
  falls: Fall[];
}

async function loadDressing(name: Formation): Promise<Dressing> {
  const response = await fetch(data[`/assets/processed/terrain_${name}.json`]!);
  if (!response.ok) throw new Error(`Could not load the plants of ${name}`);
  return (await response.json()) as Dressing;
}

/** The light that casts shadows, once this part has been added to the scene. */
function findSun(from: THREE.Object3D): THREE.DirectionalLight | null {
  let root = from;
  while (root.parent) root = root.parent;
  const lights: THREE.DirectionalLight[] = [];
  root.traverse((o) => void (o instanceof THREE.DirectionalLight && o.castShadow && lights.push(o)));
  return lights[0] ?? null;
}

/** Sea stacks, cliffs, floating isles and arches, with their plants and waterfalls. Built by build_terrain.py. */
export async function buildTerrain(): Promise<WorldPart> {
  const object = new THREE.Group();
  const names = Object.keys(formationPlacements(() => 0, rng(1))) as Formation[];
  const [grain, plantSheet, ...loaded] = await Promise.all([
    grainTextures(),
    loadTexture('terrain_plants', true),
    ...names.map(async (name) => {
      const [gltf, baked, dressing] = await Promise.all([loadAsset(name), loadTexture(`terrain_${name}`), loadDressing(name)]);
      return { name, gltf, baked, dressing };
    }),
  ]);
  const byName = new Map(loaded.map((l) => [l.name, l]));

  // The canyon walls are set by how far each rock really reaches, so the flight lane is always clear.
  const reach = (name: Formation, turn: number, side: number): number => {
    const mesh = byName.get(name)!.gltf.scene.getObjectByName(`${name}_LOD1`) as THREE.Mesh;
    const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
    const p = new THREE.Vector3();
    let furthest = 0;
    mesh.updateWorldMatrix(true, false);
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      furthest = Math.max(furthest, side * (p.x * Math.cos(turn) + p.z * Math.sin(turn)));
    }
    return furthest;
  };
  const layout = formationPlacements(reach, rng(7));

  const light: Light = { sun: uniform(new THREE.Vector3(0, 1, 0)), colour: uniform(new THREE.Color()) };
  const plants = new PlantCards(plantSheet, light);
  const falls: { fall: Fall; at: Placement }[] = [];
  const rocks = loaded.map(({ name, gltf, baked, dressing }) => {
    const lods = new RockLods(gltf, name, layout[name], rockMaterial(baked, grain, light));
    plants.addHosts(dressing.plants, lods.instances);
    for (const at of layout[name]) for (const fall of dressing.falls) falls.push({ fall, at });
    object.add(lods);
    return lods;
  });
  const water = buildFalls(falls, light);
  object.add(plants, water.object);

  let sun: THREE.DirectionalLight | null = null;
  return {
    object,
    update(camera, time) {
      if (!sun) {
        sun = findSun(object);
        // Simplified shadow casters live on their own layer, so the main pass never draws them.
        sun?.shadow.camera.layers.enable(SHADOW_LAYER);
      }
      if (sun) {
        light.sun.value.copy(sun.position).sub(sun.target.position).normalize();
        light.colour.value.copy(sun.color).multiplyScalar(sun.intensity);
      }
      for (const r of rocks) r.update(camera);
      plants.update(camera, time);
      water.update(time);
    },
  };
}

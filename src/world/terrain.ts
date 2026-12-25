import * as THREE from 'three/webgpu';
import { texture, uv } from 'three/tsl';
import { loadTexture } from '../rendering/ktx2';
import { rng } from './noise';
import { loadAsset, type Placement } from './assets';
import { formationPlacements, type Formation } from './terrainLayout';
import { hollowRound, RockLods, RockShadows } from './terrainRocks';
import { grainTextures, rockMaterial } from './terrainMaterials';
import { sodTextures } from './terrainSod';
import { PlantCards, type PlantRow } from './terrainPlants';
import { setShore } from '../rendering/sea';
import { findShore } from './shore';
import { buildFalls, buildSurf, type Fall } from './terrainWater';
import type { WorldPart } from './index';

const data = import.meta.glob<string>('/assets/processed/terrain_*.json', { query: '?url', import: 'default', eager: true });

/** One pixel in place of a picture that is still to come. */
function standIn(): THREE.Texture {
  const pixel = new THREE.DataTexture(new Uint8Array([128, 255, 128, 255]), 1, 1);
  pixel.needsUpdate = true;
  return pixel;
}

interface Dressing {
  plants: PlantRow[];
  falls: Fall[];
}

async function loadDressing(name: Formation): Promise<Dressing> {
  const response = await fetch(data[`/assets/processed/terrain_${name}.json`]!);
  if (!response.ok) throw new Error(`Could not load the plants of ${name}`);
  return (await response.json()) as Dressing;
}

/** Rocks that the title shows. The others are far off behind it, and get their pictures later. */
const SHOWN: ReadonlySet<Formation> = new Set<Formation>(['arch_hero', 'arch_small', 'isle_broad', 'isle_ridge', 'isle_shard']);

/** Sea stacks, cliffs, floating isles and arches, with their plants and waterfalls. Built by build_terrain.py. */
export async function buildTerrain(): Promise<WorldPart> {
  const object = new THREE.Group();
  const names = Object.keys(formationPlacements(() => 0, rng(1))) as Formation[];
  const [grain, sod, plantSheet, sprigs, ...loaded] = await Promise.all([
    grainTextures(),
    sodTextures(),
    loadTexture('terrain_plants'),
    loadTexture('terrain_sprigs'),
    ...names.map(async (name) => {
      const [gltf, baked, dressing] = await Promise.all([loadAsset(name), SHOWN.has(name) ? loadTexture(`terrain_${name}`) : standIn(), loadDressing(name)]);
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

  const plants = new PlantCards(plantSheet, sprigs);
  const falls: { fall: Fall; at: Placement }[] = [], waiting: (() => Promise<void>)[] = [];
  const rocks = loaded.map(({ name, gltf, baked, dressing }) => {
    const bake = texture(baked, uv());
    if (!SHOWN.has(name)) waiting.push(async () => { bake.value = await loadTexture(`terrain_${name}`); });
    const lods = new RockLods(gltf, name, layout[name], rockMaterial(bake, grain, sod, false, name === 'glade'), rockMaterial(bake, grain, sod, true, name === 'glade'));
    lods.name = name;
    plants.addHosts(dressing.plants, lods.instances);
    for (const at of layout[name]) for (const fall of dressing.falls) falls.push({ fall, at });
    object.add(lods);
    return lods;
  });
  const shore = findShore(rocks.map((r) => r.solid()));
  const water = buildFalls(falls), surf = buildSurf(shore);
  setShore(shore, water.feet);
  object.add(plants, water.object, surf.object);

  const shadows = new RockShadows(rocks);
  object.add(shadows);
  const hollows = rocks.flatMap((r) => r.instances);
  return {
    object,
    rest: async () => void (await Promise.all(waiting.map((fetch) => fetch()))),
    update(camera, time) {
      const hollow = hollowRound(camera.position, hollows);
      for (const r of rocks) r.update(camera, hollow);
      shadows.update();
      plants.update(camera, time);
      water.update(time, camera.position);
      surf.update(time, camera.position);
    },
  };
}

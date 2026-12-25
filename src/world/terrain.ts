import * as THREE from 'three/webgpu';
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
import { cutBeds, type Stream } from './streamBed';
import { buildStreams } from './streams';
import { buildFalls, buildSurf, type Fall } from './terrainWater';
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

  const plants = new PlantCards(plantSheet, sprigs);
  const falls: { fall: Fall; at: Placement; stream: Stream | undefined }[] = [];
  const rocks = loaded.map(({ name, gltf, baked, dressing }) => {
    // The glade's little fall and its pool have been laid out by hand
    const beds = name === 'glade' ? [] : cutBeds(gltf, name, dressing.falls);
    const lods = new RockLods(gltf, name, layout[name], rockMaterial(baked, grain, sod, false, name === 'glade'), rockMaterial(baked, grain, sod, true, name === 'glade'));
    lods.name = name;
    plants.addHosts(dressing.plants, lods.instances);
    for (const at of layout[name]) dressing.falls.forEach((fall, i) => falls.push({ fall: { ...fall, path: beds[i]?.path ?? fall.path }, at, stream: beds[i] }));
    object.add(lods);
    return lods;
  });
  const shore = findShore(rocks.map((r) => r.solid()));
  const streams = buildStreams(falls), water = buildFalls(falls), surf = buildSurf(shore);
  setShore(shore, water.feet);
  object.add(plants, streams.object, water.object, surf.object);

  const shadows = new RockShadows(rocks);
  object.add(shadows);
  const hollows = rocks.flatMap((r) => r.instances);
  return {
    object,
    update(camera, time) {
      const hollow = hollowRound(camera.position, hollows);
      for (const r of rocks) r.update(camera, hollow);
      shadows.update();
      plants.update(camera, time);
      streams.update(camera.position);
      water.update(time, camera.position);
      surf.update(time, camera.position);
    },
  };
}

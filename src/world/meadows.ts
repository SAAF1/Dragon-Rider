import * as THREE from 'three/webgpu';
import { stillAir, windAt } from '../physics/wind';
import { Buildings } from './architecture';
import type { WorldPart } from './index';
import { closeRise, CloseRock } from './closeRock';
import { courtPrints } from './academy';
import { gladePrints, GROVES } from './glade';
import { Grass, grassReach } from './terrainGrass';
import { cliffHeights, grainTextures } from './terrainMaterials';
import { meadowCells, type Cell, type Footprint, type Lift } from './terrainMeadow';
import { PlantCards } from './terrainPlants';
import { Undergrowth } from './terrainUndergrowth';
import { loadTexture } from '../rendering/ktx2';
import { LUMEN } from '../light/lumen';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import { sodTextures } from './terrainSod';
import { RockLods, type RockInstance } from './terrainRocks';

const frustum = new THREE.Frustum(), projection = new THREE.Matrix4(), sphere = new THREE.Sphere();

/** One copy of a rock. Its level ground is worked out when the camera first comes near. */
interface Host { rock: RockInstance; geometry: THREE.BufferGeometry; cells?: Cell[] }

/** Nothing grows through a floor. Eaves stick out over the grass, so the sides are drawn in a little. */
function footprints(world: THREE.Object3D): { print: Footprint; centre: THREE.Vector3; radius: number }[] {
  const out: { print: Footprint; centre: THREE.Vector3; radius: number }[] = [];
  world.traverse((o) => {
    if (!(o instanceof Buildings)) return;
    for (const { geometry, matrix } of o.solids()) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!;
      const ball = new THREE.Box3(min, max).getBoundingSphere(new THREE.Sphere()).applyMatrix4(matrix);
      const low = min.clone(), high = max.clone();
      for (const axis of ['x', 'z'] as const) {
        const inset = Math.min(0.9, (high[axis] - low[axis]) * 0.12);
        low[axis] += inset;
        high[axis] -= inset;
      }
      low.y -= 0.7;
      out.push({ print: { inverse: matrix.clone().invert(), low, high }, centre: ball.center, radius: ball.radius });
    }
  });
  return out;
}

/** Grass and everything else that grows on level ground near the camera. Needs the terrain and the buildings in place. */
export async function buildMeadows(): Promise<WorldPart> {
  const [grain, sod, sprigs, heights] = await Promise.all([grainTextures(), sodTextures(), loadTexture('terrain_sprigs'), cliffHeights()]);
  const grass = new Grass(grain, sod.blades), undergrowth = new Undergrowth(sprigs, grain, sod);
  const object = new THREE.Group();
  object.add(grass, undergrowth);

  let hosts: Host[] | undefined;
  let cards: PlantCards | undefined;
  let close: CloseRock | undefined;
  let prints: ReturnType<typeof footprints> = [];
  const near = new Map<Cell, readonly Footprint[]>();
  const blocked = (cell: Cell) => {
    let found = near.get(cell);
    if (!found) near.set(cell, found = prints.filter((p) => p.centre.distanceTo(cell.centre) < p.radius + cell.radius).map((p) => p.print));
    return found;
  };
  // Slopes near the camera wear a skin of finer rock, and things must stand on that
  const lift: Lift = (x, y, z, nx, nz, up, relief, prints) => {
    const flat = Math.sqrt(Math.max(1 - up * up, 0)) / Math.max(Math.hypot(nx, nz), 1e-4);
    return closeRise(heights, x, y, z, nx * flat, up, nz * flat, relief, prints);
  };
  const air = stillAir();
  LUMEN.grow(GROVES);

  return {
    object,
    // Grass keeps off the floors of new buildings
    joined() {
      if (!hosts) return;
      prints.splice(0, Infinity, ...footprints(object.parent ?? object), ...gladePrints(), ...courtPrints());
      near.clear();
    },
    update(camera, time) {
      const { r, g, b } = LIGHT.sunlight.value;
      LUMEN.update(camera.position, time, 0.2126 * r + 0.7152 * g + 0.0722 * b);
      windAt(camera.position, air);
      AIR.local.set(air.wind.x, air.wind.z).multiplyScalar(0.6);

      if (!hosts) {
        const world = object.parent ?? object;
        hosts = [];
        const lods: RockLods[] = [];
        world.traverse((o) => {
          if (o instanceof PlantCards) cards = o;
          if (o instanceof RockLods) lods.push(o);
          if (o instanceof RockLods) for (const rock of o.instances) hosts!.push({ rock, geometry: (o.children[0] as THREE.InstancedMesh).geometry });
        });
        prints = [...footprints(world), ...gladePrints(), ...courtPrints()];
        object.add(close = new CloseRock(lods, heights, prints));
      }
      close!.update(camera);
      frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const reach = grassReach();
      const seen: { cell: Cell; distance: number }[] = [];
      for (const host of hosts) {
        if (host.rock.centre.distanceTo(camera.position) > host.rock.radius + reach) continue;
        host.cells ??= meadowCells(host.geometry, host.rock);
        for (const cell of host.cells) {
          const distance = Math.max(0, cell.centre.distanceTo(camera.position) - cell.radius);
          if (distance < reach && frustum.intersectsSphere(sphere.set(cell.centre, cell.radius + 1))) seen.push({ cell, distance });
        }
      }
      seen.sort((a, b) => a.distance - b.distance);
      const shade = (x: number, y: number, z: number) => cards?.shade(x, y, z) ?? 0;
      // The undergrowth goes first: it finds the trees, and grass grows thin under those.
      undergrowth.update(camera.position, frustum, cards, seen, blocked, shade, lift);
      grass.update(camera.position, frustum, seen, blocked, shade, lift);
    },
  };
}

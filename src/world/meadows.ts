import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { stillAir, windAt } from '../physics/wind';
import { Buildings } from './architecture';
import type { WorldPart } from './index';
import { Grass } from './terrainGrass';
import { grainTextures } from './terrainMaterials';
import { meadowCells, type Cell, type Footprint } from './terrainMeadow';
import { PlantCards } from './terrainPlants';
import { Undergrowth } from './terrainUndergrowth';
import { loadTexture } from '../rendering/ktx2';
import { sodTextures } from './terrainSod';
import { RockLods, type RockInstance } from './terrainRocks';

/** Nothing on the ground is drawn beyond this. */
const REACH = 190;
/** The sea breeze that always blows, in metres per second. */
const BREEZE = new THREE.Vector2(3.1, -1.9);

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
  const [grain, sod, sprigs] = await Promise.all([grainTextures(), sodTextures(), loadTexture('terrain_sprigs')]);
  const time = uniform(0), wind = uniform(BREEZE.clone()), travel = uniform(new THREE.Vector2());
  const breeze = { time, wind, travel };
  const grass = new Grass(grain, sod.blades, breeze), undergrowth = new Undergrowth(sprigs, grain, sod, breeze);
  const object = new THREE.Group();
  object.add(grass, undergrowth);

  let hosts: Host[] | undefined;
  let cards: PlantCards | undefined;
  let prints: ReturnType<typeof footprints> = [];
  const near = new Map<Cell, readonly Footprint[]>();
  const blocked = (cell: Cell) => {
    let found = near.get(cell);
    if (!found) near.set(cell, found = prints.filter((p) => p.centre.distanceTo(cell.centre) < p.radius + cell.radius).map((p) => p.print));
    return found;
  };
  const air = stillAir();

  return {
    object,
    update(camera, now) {
      const dt = THREE.MathUtils.clamp(now - time.value, 0, 0.25);
      time.value = now;
      windAt(camera.position, air);
      wind.value.set(air.wind.x, air.wind.z).multiplyScalar(0.6).add(BREEZE);
      travel.value.addScaledVector(wind.value, dt);

      if (!hosts) {
        const world = object.parent ?? object;
        hosts = [];
        world.traverse((o) => {
          if (o instanceof PlantCards) cards = o;
          if (o instanceof RockLods) for (const rock of o.instances) hosts!.push({ rock, geometry: (o.children[0] as THREE.InstancedMesh).geometry });
        });
        prints = footprints(world);
      }
      frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const seen: { cell: Cell; distance: number }[] = [];
      for (const host of hosts) {
        if (host.rock.centre.distanceTo(camera.position) > host.rock.radius + REACH) continue;
        host.cells ??= meadowCells(host.geometry, host.rock);
        for (const cell of host.cells) {
          const distance = Math.max(0, cell.centre.distanceTo(camera.position) - cell.radius);
          if (distance < REACH && frustum.intersectsSphere(sphere.set(cell.centre, cell.radius + 1))) seen.push({ cell, distance });
        }
      }
      seen.sort((a, b) => a.distance - b.distance);
      grass.update(seen, blocked);
      undergrowth.update(camera.position, frustum, cards, seen, blocked);
    },
  };
}

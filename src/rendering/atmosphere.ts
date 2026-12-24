import * as THREE from 'three/webgpu';
import { cameraPosition, clamp, dot, float, fog, max, mix, normalize, normalWorldGeometry, positionWorld, pow, shadow, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import { AIR } from '../light/worldField';
import { MOODS, type LookName, type Mood } from '../light/moods';
import { LIGHT, SkyLight } from '../light/surroundings';
import { fireOn, strike } from '../light/fires';
import type { CloudField } from './clouds';
import { makeSea, SWELL } from './sea';
import { SUN } from './sun';

const DOME_RADIUS = 14000;
/** Simplified stand-ins that only cast shadows live on this layer. */
export const SHADOW_ONLY_LAYER = 1;
/** Things that also need fine shadows on themselves and each other: the dragon, the rider and nearby creatures. */
export const HERO_LAYER = 2;
/** Half the width in metres of the landscape's shadow map, and of the sharp one that follows the dragon. */
const SHADOW_RANGE = 1100;
const HERO_RANGE = 14;

function aim(shadow: THREE.DirectionalLightShadow, range: number, ...layers: number[]): void {
  const cam = shadow.camera;
  cam.left = cam.bottom = -range;
  cam.right = cam.top = range;
  cam.near = 10;
  cam.far = 6000;
  cam.layers.disableAll();
  for (const layer of layers) cam.layers.enable(layer);
}

/** Sky, sun, sea and haze for any mood. The thin high clouds are painted on the sky; the ones with volume are in clouds.ts. */
export class Atmosphere {
  readonly group = new THREE.Group();
  /** The light that everything stands in. */
  readonly light = LIGHT;
  mood: Mood = MOODS.arches_golden;
  private readonly cover = uniform(0.5);
  private readonly storm = uniform(0);
  private readonly time = uniform(0);
  private readonly sun = new THREE.DirectionalLight(0xffffff, 1);
  private readonly dome: THREE.Mesh;
  private readonly sea = makeSea({ light: this.light, cover: this.cover, time: this.time });
  /** Holds the sharp shadow map. Not in the scene, so it adds no light of its own. */
  private readonly hero = new THREE.DirectionalLight();
  /** For players who asked for less motion. */
  calm = false;
  /** Where the sun stands: radians from +z towards +x. */
  heading = 0;

  constructor(scene: THREE.Scene, private readonly field: CloudField) {
    this.light.cloudBelow = (p) => field.below(p);
    this.dome = this.makeDome();
    this.sun.castShadow = true;
    aim(this.sun.shadow, SHADOW_RANGE, SHADOW_ONLY_LAYER);
    aim(this.hero.shadow, HERO_RANGE, HERO_LAYER);
    // Outside its own box the sharp map reads as fully lit, so the two simply multiply.
    const lit = (light: THREE.DirectionalLight) => shadow(light) as unknown as THREE.Node<'float'>; // the types leave this out
    // Bumps drawn on a surface that faces away from the sun must not catch it
    const facing = smoothstep(-0.1, 0.03, dot(normalWorldGeometry, SUN.direction));
    (this.sun.shadow as unknown as { shadowNode: THREE.Node }).shadowNode = float(lit(this.sun)).mul(lit(this.hero)).mul(field.sunlight(positionWorld)).mul(facing);
    this.group.add(this.dome, this.sea.mesh, this.sun, this.sun.target, new SkyLight(this.light));
    scene.add(this.group);

    // Distance haze takes the sky's colour in each direction
    scene.fogNode = fog(this.light.haze(normalize(positionWorld.sub(cameraPosition))), this.light.mistShare(cameraPosition, positionWorld));
  }

  setShadowSize(size: number): void {
    if (this.sun.shadow.mapSize.x === size) return;
    for (const { shadow } of [this.sun, this.hero]) {
      shadow.mapSize.set(size, size);
      shadow.map?.dispose();
      shadow.map = null;
      // Push the lookup off the surface by about a pixel and a half
      shadow.normalBias = ((shadow.camera.right - shadow.camera.left) / size) * 1.5;
    }
  }

  /** Cut to a look, with the sun as far to the side of the view as its plate has it. change: parts of its mood to replace. */
  apply(name: LookName, camera: THREE.PerspectiveCamera, sunAside: number, change: Partial<Mood> = {}): void {
    const forward = camera.getWorldDirection(new THREE.Vector3());
    this.set({ ...MOODS[name], ...change }, true);
    this.heading = Math.atan2(forward.x, forward.z) + THREE.MathUtils.degToRad(sunAside);
    this.light.aim(this.heading);
    this.sun.color.copy(SUN.colour.value);
    AIR.settle(this.mood);
  }

  /** Follow weather that moves a little every frame. */
  follow(mood: Mood, heading: number): void {
    this.heading = heading;
    this.light.face(heading, mood.height);
    this.set(mood, false);
  }

  private set(mood: Mood, atOnce: boolean): void {
    this.mood = mood;
    this.cover.value = this.field.cover.value = mood.cover;
    this.storm.value = mood.storm;
    SWELL.value = mood.swell;
    this.light.become(mood, atOnce);
  }

  /** hero is what the sharp shadow map follows. */
  update(camera: THREE.PerspectiveCamera, time: number, hero: THREE.Vector3): void {
    this.time.value = time;
    AIR.update(time, this.mood);
    this.light.update();
    strike(camera.position, time, this.mood.storm, this.calm);
    this.sun.color.copy(SUN.colour.value);
    this.field.update();
    this.dome.position.copy(camera.position);
    this.sea.follow(camera.position);
    // Keep the landscape's shadow map centred ahead of the camera, moving in steps so edges do not shimmer.
    const ahead = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(SHADOW_RANGE * 0.7).add(camera.position);
    this.sun.target.position.copy(ahead.divideScalar(20).round().multiplyScalar(20));
    this.hero.target.position.copy(hero);
    for (const light of [this.sun, this.hero]) {
      light.position.copy(light.target.position).addScaledVector(SUN.direction.value, 3000);
      light.updateMatrixWorld();
      light.target.updateMatrixWorld();
    }
  }

  private makeDome(): THREE.Mesh {
    const { light, cover, time } = this;
    const dir = normalize(positionWorld.sub(cameraPosition)) as THREE.Node<'vec3'>;
    const up = clamp(dir.y, 0, 1);
    const toSun = max(dot(dir, SUN.direction), 0);
    const sun = SUN.colour as unknown as THREE.Node<'vec3'>;
    const base = light.smoothSky(dir, 1).toVar();
    const disc = sun.mul(pow(toSun, 9000).mul(26).add(pow(toSun, 700).mul(0.5)));
    const plane = dir.xz.div(up.add(0.12)).mul(1.3).add(vec2(time.mul(0.002), 0));
    // Broad fields of cloud, folded into billows, with torn wisps on those
    const { field } = this;
    const noise = (at: THREE.Node<'vec2'>) => {
      const broad = field.sample(vec3(at.mul(0.16), 0.31)).r.toVar();
      const billow = field.sample(vec3(at.mul(0.47).add(broad.mul(0.16)), 0.67)).r;
      const torn = field.sample(vec3(at.mul(1.35).add(broad.mul(0.3)), 0.12)).g;
      const thread = field.sample(vec3(at.mul(4.3).add(billow.mul(0.4)), 0.83)).g;
      return broad.mul(0.58).add(billow.mul(0.24)).add(torn.oneMinus().mul(0.12)).add(thread.oneMinus().mul(0.06));
    };
    const density = noise(plane).toVar();
    // Measured: this leaves the asked share of the sky filled
    const edge = float(0.606).sub(cover.mul(0.4));
    const thick = smoothstep(edge, edge.add(0.18), density).mul(smoothstep(0.01, 0.16, dir.y)).toVar();
    // How much cloud the sunlight has crossed: what lies a little nearer the sun
    const towards = SUN.direction.xz.sub(dir.xz).mul(0.22);
    const ahead = noise(plane.add(towards) as THREE.Node<'vec2'>).toVar();
    const before = smoothstep(edge, edge.add(0.3), ahead);
    // The side of each billow that turns to the light, from -1 to 1: storms are deep, so theirs stand out most
    const relief = clamp(density.sub(ahead).mul(9), -1, 1), depth = this.storm.mul(0.4).add(0.22);
    const arrives = before.mul(-2.6).exp(), forward = pow(toSun, 6).mul(1.1).add(pow(toSun, 60).mul(2)).add(0.16);
    // These clouds lie some three kilometres up
    const high = cameraPosition.add(dir.mul(max(float(3400).sub(cameraPosition.y), 300).div(up.add(0.03))));
    const lit = (light.cloudShade as unknown as THREE.Node<'vec3'>).mul(mix(float(1.05), mix(float(0.55), float(0.3), this.storm), thick)).mul(relief.mul(depth).add(1)).add(sun.mul(arrives).mul(forward).mul(mix(float(1), float(0.45), thick)).mul(relief.mul(depth).mul(1.4).add(1))).add(fireOn(high as THREE.Node<'vec3'>, vec3(0, -1, 0)).mul(0.24).mul(relief.mul(0.5).add(1)));
    // Far clouds are seen through as much air as the sky behind them
    const cloudy = mix(base, lit, smoothstep(0, 0.22, dir.y).mul(0.75).add(0.25));

    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
    material.colorNode = mix(base.add(disc), cloudy, thick.mul(0.94));
    const dome = new THREE.Mesh(new THREE.SphereGeometry(DOME_RADIUS, 32, 16), material);
    dome.renderOrder = -1;
    dome.frustumCulled = false;
    return dome;
  }
}

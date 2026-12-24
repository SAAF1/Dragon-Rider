import * as THREE from 'three/webgpu';
import { cameraPosition, dot, exp, float, fog, length, max, mix, normalize, normalWorldGeometry, positionWorld, pow, shadow, smoothstep, vec4 } from 'three/tsl';
import { AIR } from '../light/worldField';
import { MOODS, type LookName, type Mood } from '../light/moods';
import { shared } from '../light/shared';
import { LIGHT, SkyLight } from '../light/surroundings';
import { FIRES, strike } from '../light/fires';
import { KEY, type Candle } from '../light/key';
import { LAMPS } from '../world/lamps';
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
/** What the sharp shadow map follows. */
const middle = new THREE.Vector3(), off = new THREE.Vector3();
/** Whether something this big can throw a sharp shadow, wherever it stands along the light. The rest need not be drawn for it. */
export function castsSharply(at: THREE.Vector3, radius: number): boolean {
  off.copy(at).sub(middle);
  if (KEY.lit) return off.length() < HERO_RANGE + radius;
  return off.addScaledVector(SUN.direction.value, -off.dot(SUN.direction.value)).length() < HERO_RANGE * Math.SQRT2 + radius;
}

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
  private readonly cover = shared(0.5);
  private readonly time = shared(0);
  private readonly sun = new THREE.DirectionalLight(0xffffff, 1);
  private readonly dome: THREE.Mesh;
  private readonly sea = makeSea({ light: this.light, cover: this.cover, time: this.time });
  /** Holds the sharp shadow map. Not in the scene, so it adds no light of its own. */
  private readonly hero = new THREE.DirectionalLight();
  /** How the sharp shadow map is drawn from the sun, and from a lamp near the hero. */
  private readonly fromSun = this.hero.shadow.camera;
  private readonly fromLamp = new THREE.PerspectiveCamera(105, 1, 0.2, 40);
  private last = 0;
  /** For players who asked for less motion. */
  calm = false;
  /** Where the sun stands: radians from +z towards +x. */
  heading = 0;

  constructor(scene: THREE.Scene, private readonly field: CloudField) {
    this.light.cloudBelow = (p) => field.below(p);
    this.light.cloudAbove = (p) => field.patches(p);
    this.dome = this.makeDome();
    this.sun.castShadow = true;
    aim(this.sun.shadow, SHADOW_RANGE, SHADOW_ONLY_LAYER);
    aim(this.hero.shadow, HERO_RANGE, HERO_LAYER);
    this.fromLamp.layers.set(HERO_LAYER);
    // Outside its own box the sharp map reads as fully lit, so the two simply multiply.
    const lit = (light: THREE.DirectionalLight) => shadow(light) as unknown as THREE.Node<'float'>; // the types leave this out
    // Bumps drawn on a surface that faces away from the sun must not catch it
    const facing = smoothstep(-0.1, 0.03, dot(normalWorldGeometry, SUN.direction));
    const sharp = KEY.shade = lit(this.hero);
    (this.sun.shadow as unknown as { shadowNode: THREE.Node }).shadowNode = float(lit(this.sun)).mul(mix(sharp, float(1), KEY.on)).mul(field.sunlight(positionWorld)).mul(facing);
    this.group.add(this.dome, this.sea.mesh, this.sun, this.sun.target, new SkyLight(this.light));
    scene.add(this.group);

    // Distance haze takes the sky's colour in each direction
    // However clear the air, the world has melted into the sky before the sea comes to its end
    const end = smoothstep(6800, 10400, length(positionWorld.sub(cameraPosition)));
    scene.fogNode = fog(this.light.haze(normalize(positionWorld.sub(cameraPosition))), max(this.light.mistShare(cameraPosition, positionWorld), end));
  }

  setShadowSize(size: number): void {
    if (this.sun.shadow.mapSize.x === size) return;
    for (const { shadow } of [this.sun, this.hero]) {
      shadow.mapSize.set(size, size);
      shadow.map?.dispose();
      shadow.map = null;
      // Push the lookup off the surface by about a pixel and a half
      shadow.normalBias = ((shadow === this.sun.shadow ? SHADOW_RANGE : HERO_RANGE) * 2 / size) * 1.5;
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
    this.field.low.value = mood.low;
    this.field.storm.value = mood.storm;
    this.field.tempest.value = mood.tempest ?? 0;
    SWELL.value = mood.swell;
    this.light.become(mood, atOnce);
  }

  /** False while a scene that stands still is drawn again and again. */
  set shadowsMove(yes: boolean) {
    for (const { shadow } of [this.sun, this.hero]) shadow.autoUpdate = yes;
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
    middle.copy(hero);
    this.lend(hero, time);
    for (const light of [this.sun, this.hero]) {
      if (light === this.hero && KEY.lit) light.position.copy(KEY.at.value);
      else light.position.copy(light.target.position).addScaledVector(SUN.direction.value, 3000);
      light.updateMatrixWorld();
      light.target.updateMatrixWorld();
    }
  }

  /** After sunset the sharp shadow map goes to the lamp that lights the hero most. */
  private lend(hero: THREE.Vector3, time: number): void {
    const dt = Math.abs(time - this.last), { near } = FIRES, candles: Candle[] = [];
    this.last = time;
    if (this.mood.height < -0.5) {
      candles.push(...LAMPS.candles(hero, HERO_RANGE));
      const { r, g, b } = near.glow.value, at = near.from.value, far = at.distanceTo(hero);
      if (far < HERO_RANGE) candles.push({ id: near, at, arrives: ((r * 0.21 + g * 0.72 + b * 0.07) / 0.53) * (near.size.value ** 2 / (far * far + 0.4)) });
    }
    KEY.choose(candles.filter((c) => c.arrives > 0.02), near, dt);
    if (!dt || dt > 0.5) KEY.settle();
    const { shadow } = this.hero, view = KEY.lit ? this.fromLamp : this.fromSun;
    if (shadow.camera === (view as THREE.Camera)) return;
    view.coordinateSystem = shadow.camera.coordinateSystem;
    view.updateProjectionMatrix();
    (shadow as { camera: THREE.Camera }).camera = view;
  }

  /** The sun itself, with the bright air right round it. */
  disc(way: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
    const toSun = max(dot(way, SUN.direction), 0);
    return (SUN.colour as unknown as THREE.Node<'vec3'>).mul(pow(toSun, 9000).mul(26).add(pow(toSun, 700).mul(0.5))) as THREE.Node<'vec3'>;
  }

  /** The open sky as it is drawn. Towards the horizon it is seen through ever more mist, so it meets the far sea without a line. */
  sky(way: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
    return mix(this.light.smoothSky(way, 1), this.light.haze(way), exp(max(way.y, 0).mul(-26))).add(this.disc(way)) as THREE.Node<'vec3'>;
  }

  private makeDome(): THREE.Mesh {
    const dir = normalize(positionWorld.sub(cameraPosition)) as THREE.Node<'vec3'>;

    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
    // No alpha on open sky: whatever then adds some glows in front of it
    material.outputNode = vec4(this.sky(dir), 0);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(DOME_RADIUS, 32, 16), material);
    dome.renderOrder = -1;
    dome.frustumCulled = false;
    return dome;
  }
}

import * as THREE from 'three/webgpu';
import {
  cameraPosition, cross, dot, exp, float, floor, Fn, fog, fract, If, length, max, mix, mx_noise_float, normalize, normalWorldGeometry, positionWorld, pow, shadow, sin, smoothstep, sqrt, vec2, vec3, vec4,
} from 'three/tsl';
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
/** Radians from the middle of the moon to its rim. Larger than the real one, as painters and films have it. */
const MOON_WIDE = 0.03;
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

  /** The sun or the moon itself, with the bright air right round it. */
  disc(way: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
    return Fn(() => {
      const toSun = max(dot(way, SUN.direction), 0).toVar(), shape = pow(toSun, 9000).mul(26).add(pow(toSun, 700).mul(0.5)).toVar();
      If(this.light.night.greaterThan(0), () => {
        // A ball lit from the side, with its dark plains and the pale rays of its craters
        const right = normalize(cross(SUN.direction, vec3(0, 1, 0))), over = cross(right, SUN.direction);
        const at = vec2(dot(way, right), dot(way, over)).div(MOON_WIDE).toVar(), out = length(at).toVar();
        const face = vec3(at, sqrt(max(float(1).sub(out.mul(out)), 0))).toVar();
        const plains = smoothstep(-0.22, 0.3, mx_noise_float(face.mul(1.6).add(vec3(3.1, 7.7, 1.3))).add(mx_noise_float(face.mul(5.3)).mul(0.3)));
        const pitted = mx_noise_float(face.mul(13)).mul(0.12).add(1);
        const lit = smoothstep(-0.03, 0.42, dot(face, normalize(vec3(-0.6, 0.35, 0.74)))).mul(mix(float(0.42), float(1), plains)).mul(pitted);
        const ball = smoothstep(1, 0.95, out).mul(toSun.greaterThan(0.9).select(1, 0)).mul(lit).mul(0.42);
        shape.assign(ball.add(pow(toSun, 900).mul(0.05)).add(pow(toSun, 90).mul(0.014)));
      });
      return (SUN.colour as unknown as THREE.Node<'vec3'>).mul(shape);
    })() as unknown as THREE.Node<'vec3'>;
  }

  /** Stars where the sky is dark enough for them. They drown near the last glow, near the moon and in the haze over the sea. */
  private stars(way: THREE.Node<'vec3'>, sky: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
    return Fn(() => {
      const light = float(0).toVar();
      If(this.light.night.greaterThan(0).and(way.y.greaterThan(0.02)), () => {
        for (const [many, share] of [[46, 0.09], [92, 0.05]] as const) {
          // One in many cells of a fine grid round the eye holds a star, anywhere inside it
          const p = way.mul(many), cell = floor(p), luck = fract(sin(dot(cell, vec3(127.1, 311.7, 74.7))).mul(43758.5453)).toVar();
          const seat = fract(vec3(luck.mul(91.7), luck.mul(57.3), luck.mul(31.9))).mul(0.6).add(0.2), off = length(p.sub(cell).sub(seat)).div(many).toVar();
          const twinkle = sin(this.time.mul(luck.mul(5).add(1.5)).add(luck.mul(400))).mul(0.25).add(0.75);
          const size = fract(luck.mul(713.1)).pow(5).mul(1.4).add(0.12);
          light.addAssign(smoothstep(0.0011, 0.0002, off).mul(luck.lessThan(share).select(1, 0)).mul(size).mul(twinkle));
        }
      });
      // Against the brightness of the sky around them, so they fade as the glow in the west grows
      const dim = dot(this.light.down, vec3(0.2126, 0.7152, 0.0722)).mul(0.55);
      const drown = exp(dot(sky, vec3(0.2126, 0.7152, 0.0722)).div(max(this.light.down.y, 1e-4)).mul(-5));
      return vec3(0.9, 0.95, 1).mul(light).mul(dim).mul(drown).mul(this.light.night).mul(smoothstep(0.02, 0.3, way.y));
    })() as unknown as THREE.Node<'vec3'>;
  }

  /** The open sky as it is drawn. Towards the horizon it is seen through ever more mist, so it meets the far sea without a line. */
  sky(way: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
    return Fn(() => {
      const air = mix(this.light.smoothSky(way, 1), this.light.haze(way), exp(max(way.y, 0).mul(-26))).toVar() as THREE.Node<'vec3'>;
      return air.add(this.disc(way)).add(this.stars(way, air));
    })() as unknown as THREE.Node<'vec3'>;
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

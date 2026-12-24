import * as THREE from 'three/webgpu';
import {
  cameraPosition, clamp, color, dot, exp, float, fog, length, max, mix, mx_fractal_noise_float, normalize,
  positionWorld, pow, shadow, smoothstep, transformNormalToView, uniform, vec2, vec3, vertexColor,
} from 'three/tsl';
import { getLook, type LookName } from './looks';
import { makeCloudDeck } from './cloudDeck';
import { CLOUD_DECK_ALTITUDE, CROWN_DECK_ALTITUDE, HIGH_DECK_ALTITUDE } from '../world/zones';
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

/**
 * Sky, sun, sea, fog and a placeholder cloud deck, all coloured from art_bible_spec.json.
 * Milestone 4 replaces the deck and the painted sky clouds with ray-marched volumes.
 */
export class Atmosphere {
  readonly group = new THREE.Group();
  private readonly u = {
    zenith: uniform(new THREE.Color()),
    deep: uniform(new THREE.Color()),
    horizon: uniform(new THREE.Color()),
    glow: uniform(new THREE.Color()),
    sea: uniform(new THREE.Color()),
    cloud: uniform(new THREE.Color()),
    sunDir: SUN.direction,
    cover: uniform(0.5),
    fogDensity: uniform(0.0002),
    time: uniform(0),
  };
  private readonly sun = new THREE.DirectionalLight();
  private readonly ambient = new THREE.HemisphereLight();
  private readonly dome: THREE.Mesh;
  private readonly decks: THREE.Mesh[];
  private readonly renderer: THREE.WebGPURenderer;
  private readonly scene: THREE.Scene;
  private readonly pmrem: THREE.PMREMGenerator;
  /** Holds the sharp shadow map. Not in the scene, so it adds no light of its own. */
  private readonly hero = new THREE.DirectionalLight();
  private skyLight?: THREE.RenderTarget;

  constructor(renderer: THREE.WebGPURenderer, scene: THREE.Scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.dome = this.makeDome();
    this.decks = this.makeDecks();
    this.sun.castShadow = true;
    aim(this.sun.shadow, SHADOW_RANGE, SHADOW_ONLY_LAYER);
    aim(this.hero.shadow, HERO_RANGE, HERO_LAYER);
    // Outside its own box the sharp map reads as fully lit, so the two simply multiply.
    const lit = (light: THREE.DirectionalLight) => shadow(light) as unknown as THREE.Node<'float'>; // the types leave this out
    (this.sun.shadow as unknown as { shadowNode: THREE.Node }).shadowNode = float(lit(this.sun)).mul(lit(this.hero));
    this.group.add(this.dome, this.makeSea(), ...this.decks, this.sun, this.sun.target, this.ambient);
    scene.add(this.group);

    // Distance haze takes the sky's colour in each direction, warmer towards the sun.
    const viewDir = normalize(positionWorld.sub(cameraPosition));
    const haze = mix(this.u.horizon, this.u.glow, pow(max(dot(viewDir, this.u.sunDir), 0), 6).mul(0.8));
    const dist = length(positionWorld.sub(cameraPosition)).mul(this.u.fogDensity);
    scene.fogNode = fog(haze, float(1).sub(exp(dist.negate())));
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

  /** azimuth 0 puts the sun straight ahead of the view, so each look keeps its plate's backlighting. */
  apply(name: LookName, camera: THREE.PerspectiveCamera): void {
    const look = getLook(name);
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const heading = Math.atan2(forward.x, forward.z) + THREE.MathUtils.degToRad(look.sun_azimuth_deg);
    const elevation = THREE.MathUtils.degToRad(look.sun_elevation_deg);
    const { u } = this;
    u.sunDir.value.set(
      Math.sin(heading) * Math.cos(elevation), Math.sin(elevation), Math.cos(heading) * Math.cos(elevation),
    );
    u.zenith.value.set(look.zenith);
    // Plates only show sky near the horizon, so overhead is a bluer, darker version of what was measured.
    u.deep.value.set(look.zenith).multiply(new THREE.Color(0.5, 0.68, 0.95));
    u.horizon.value.set(look.horizon);
    u.glow.value.set(look.glow);
    u.sea.value.set(look.sea);
    u.cloud.value.set(look.cloud);
    u.cover.value = look.cloud_cover;
    u.fogDensity.value = look.fog_density;

    this.sun.color.set(look.glow);
    this.sun.intensity = look.sun_intensity;
    SUN.colour.value.set(look.glow).multiplyScalar(look.sun_intensity);
    this.ambient.color.set(look.zenith);
    this.ambient.groundColor.set(look.horizon).multiplyScalar(0.45);
    // Most fill light now comes from the painted sky itself, so shiny and curved surfaces pick up its colours.
    this.ambient.intensity = look.ambient_intensity * 0.55;
    this.lightFromSky(look.ambient_intensity);
    this.renderer.toneMappingExposure = look.exposure;
  }

  private lightFromSky(intensity: number): void {
    const sky = new THREE.Scene();
    this.dome.position.set(0, 0, 0);
    sky.add(this.dome);
    this.skyLight?.dispose();
    this.skyLight = this.pmrem.fromScene(sky, 0, 1, DOME_RADIUS * 2);
    this.group.add(this.dome);
    this.scene.environment = this.skyLight.texture;
    this.scene.environmentIntensity = intensity * 0.6;
  }

  /** hero is what the sharp shadow map follows. */
  update(camera: THREE.PerspectiveCamera, time: number, hero: THREE.Vector3): void {
    this.u.time.value = time;
    this.dome.position.copy(camera.position);
    // The placeholder decks are flat sheets, so they only hold up when seen from above.
    for (const deck of this.decks) deck.visible = camera.position.y > deck.position.y + 60;
    // Keep the landscape's shadow map centred ahead of the camera, moving in steps so edges do not shimmer.
    const ahead = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(SHADOW_RANGE * 0.7).add(camera.position);
    this.sun.target.position.copy(ahead.divideScalar(20).round().multiplyScalar(20));
    this.hero.target.position.copy(hero);
    for (const light of [this.sun, this.hero]) {
      light.position.copy(light.target.position).addScaledVector(this.u.sunDir.value, 3000);
      light.updateMatrixWorld();
      light.target.updateMatrixWorld();
    }
  }

  private makeDome(): THREE.Mesh {
    const { u } = this;
    const dir = normalize(positionWorld.sub(cameraPosition));
    const up = clamp(dir.y, 0, 1);
    const toSun = max(dot(dir, u.sunDir), 0);
    const base = mix(u.horizon, u.deep, pow(up, 0.55));
    const glow = u.glow.mul(pow(toSun, 10).mul(0.45).add(pow(toSun, 600).mul(3)));
    const plane = dir.xz.div(up.add(0.12)).mul(1.3).add(vec2(u.time.mul(0.002), 0));
    const density = mx_fractal_noise_float(vec3(plane, 3.7), 5, 2.1, 0.52).mul(0.5).add(0.5);
    const edge = float(1).sub(u.cover);
    const cover = smoothstep(edge, edge.add(0.28), density).mul(smoothstep(0.01, 0.16, dir.y));
    const lit = mix(u.cloud.mul(1.1), u.zenith.mul(0.6), smoothstep(edge.add(0.1), edge.add(0.5), density))
      .add(u.glow.mul(pow(toSun, 5)).mul(0.35));

    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
    material.colorNode = mix(base.add(glow), lit, cover.mul(0.9));
    const dome = new THREE.Mesh(new THREE.SphereGeometry(DOME_RADIUS, 32, 16), material);
    dome.renderOrder = -1;
    dome.frustumCulled = false;
    return dome;
  }

  private makeSea(): THREE.Mesh {
    const { u } = this;
    const p = positionWorld.xz;
    // Ripples fade with distance, where they would only alias.
    const fade = exp(length(positionWorld.sub(cameraPosition)).mul(-0.0011));
    const slope = (scale: number, seed: number) =>
      mx_fractal_noise_float(vec3(p.mul(scale).add(seed), u.time.mul(0.35)), 4, 2.0, 0.55);
    const normal = normalize(vec3(slope(0.06, 0).mul(fade).mul(0.55), 1, slope(0.06, 57).mul(fade).mul(0.55)));
    const crest = smoothstep(0.32, 0.6, slope(0.03, 11)).mul(fade);

    const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
    material.colorNode = mix(u.sea.mul(0.45), color(0xdfe8e6), crest.mul(0.55));
    material.roughnessNode = mix(float(0.22), float(0.8), crest);
    material.normalNode = transformNormalToView(normal);
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(26000, 26000).rotateX(-Math.PI / 2), material);
    sea.receiveShadow = true;
    return sea;
  }

  private makeDecks(): THREE.Mesh[] {
    const material = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, roughness: 1 });
    material.colorNode = mix(this.u.cloud, vec3(1, 1, 1), 0.35);
    material.emissiveNode = this.u.cloud.mul(0.12);
    material.opacityNode = vertexColor().r;
    const deck = (altitude: number, centre: [number, number], radius: number, seed: number) => {
      const mesh = new THREE.Mesh(makeCloudDeck(radius, seed), material);
      mesh.position.set(centre[0], altitude, centre[1]);
      return mesh;
    };
    return [
      deck(CLOUD_DECK_ALTITUDE, [1500, -1500], 2600, 11),
      deck(HIGH_DECK_ALTITUDE, [1500, -2200], 2300, 23),
      deck(CROWN_DECK_ALTITUDE, [-1000, -2600], 2600, 37),
    ];
  }
}

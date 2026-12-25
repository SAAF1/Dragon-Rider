import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, clamp, cross, float, instancedBufferAttribute, instanceIndex, hash, length, max, mix, mod, mx_noise_float, normalize,
  positionGeometry, positionWorld, pow, smoothstep, sqrt, texture, uniform, uv, varying, vec2, vec3,
} from 'three/tsl';
import type { FlightState } from '../physics/flightModel';
import { THERMALS } from '../physics/wind';
import { RisingAir } from '../effects/air';
import { fireOn } from '../light/fires';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import { underFall } from '../world/terrainWater';
import { aloft, overSolid, softly } from '../rendering/behind';
import { tornWater, vapour } from '../rendering/froth';
import { WAKE } from '../rendering/wake';
import { OFTEN } from '../rendering/hold';

const DROPS = 420;
const DROP_LIFE = 1.7;
/** The body's middle is this high above water that it touches, in metres. */
const TOUCH = 1.6;
/** Points along each wingtip's trail, and the time between them. */
const TRAIL = 44, TRAIL_STEP = 1 / 36;
const MOTES = 420, MOTE_BOX = 70;
const RAIN = 1100, RAIN_BOX = 44;
/** How fast rain falls, in m/s. */
const FALL = 13;

const world = new THREE.Vector3(), next = new THREE.Vector3(), across = new THREE.Vector3(), toEye = new THREE.Vector3();

/** How hard the air under a flying dragon strikes the water, 0..1: height in metres above it, pace in metres per second. */
export const washOn = (height: number, pace: number): number => (1 - THREE.MathUtils.smoothstep(height, 2.5, 9)) * THREE.MathUtils.smoothstep(pace, 9, 26);

/** One wingtip's trail: where it was, and how strongly it pressed on the air there. */
interface Trail { points: THREE.Vector3[]; strength: number[] }

/** What the air and water do around a flying dragon: spray off the sea, vapour off the wingtips, and specks that streak past at speed. */
export class FlightEffects {
  readonly object = new THREE.Group();
  private readonly time = uniform(0);
  private readonly rush = uniform(0);
  private readonly velocity = uniform(new THREE.Vector3(0, 0, 1));
  private readonly from = new THREE.InstancedBufferAttribute(new Float32Array(DROPS * 4).fill(-1e4), 4);
  private readonly speed = new THREE.InstancedBufferAttribute(new Float32Array(DROPS * 4), 4);
  private readonly trails: Trail[] = [0, 1].map(() => ({ points: [], strength: [] }));
  private readonly ribbon = new THREE.BufferGeometry();
  private rain?: THREE.Object3D;
  /** The world's own columns of warm air. A scene shows those that it brings along. */
  private readonly warm = new RisingAir();
  private drop = 0;
  private owed = 0;
  private wetOwed = 0;
  private sinceTrail = 0;
  private touching = false;
  /** Seconds that the last step took. */
  private passed = 0;
  private owedTips = 0;
  private sank = 0;

  constructor() {
    this.object.add(this.makeSpray(), this.makeRibbon(), this.makeMotes(), this.makeRain());
    this.object.visible = false;
    for (const part of this.object.children) part.frustumCulled = false;
    this.object.add(this.warm.object);
  }

  clear(): void {
    this.object.visible = false;
    this.warm.hide();
    for (const trail of this.trails) trail.points.length = trail.strength.length = 0;
    this.from.array.fill(-1e4);
    this.from.needsUpdate = true;
    WAKE.clear();
  }

  /** tips are the wingtips in the world, height is the body's above the water. */
  update(s: FlightState, tips: readonly THREE.Vector3[], height: number, water: number, camera: THREE.Camera, time: number, dt: number): void {
    this.object.visible = true;
    this.time.value = time;
    this.rain!.visible = AIR.rain.value > 0.02;
    this.passed = dt;
    this.velocity.value.copy(s.air as THREE.Vector3).add(s.wind as THREE.Vector3);
    const pace = this.velocity.value.length();
    this.rush.value = THREE.MathUtils.smoothstep(pace, 20, 62);

    // Spray: the wash of the wings lifts it from a few metres up, and a tip or claw that touches throws much more
    const wash = washOn(height, pace);
    let stirred = wash * (0.45 + 0.45 * THREE.MathUtils.smoothstep(pace, 20, 60));
    this.owed = Math.min(this.owed + dt * wash * 130, 40);
    for (; this.owed >= 1; this.owed--) this.splash(s.position.x, water, s.position.z, 2.6, 2 + wash * 3, 1);
    this.owedTips += dt * 210;
    const each = Math.floor(this.owedTips);
    this.owedTips -= each;
    for (const tip of tips) {
      const under = water + 0.5 - tip.y;
      if (under <= 0) continue;
      stirred = 1;
      // A wing cuts the water open and throws it back and up in a sheet
      for (let i = 0; i < Math.min(each, 30); i++) this.splash(tip.x, water, tip.z, 0.35, 2.5 + Math.min(under, 1) * 4, 0.28 + Math.random() ** 2 * 0.6);
    }
    // The body strikes the water: a crown of spray, the higher the faster it came down
    const touching = height < TOUCH;
    if (touching) {
      stirred = 1.4;
      const hard = this.touching ? 0 : THREE.MathUtils.clamp(this.sank / 9, 0.25, 1);
      for (let i = 0; i < hard * 90; i++) this.splash(s.position.x, water, s.position.z, 1.4, 3 + hard * 6, 0.7 + hard, 2 + hard * 5);
      for (let i = 0; i < Math.min(each, 30); i++) this.splash(s.position.x, water, s.position.z, 1.2, 2.5 + pace * 0.06, 0.8);
    }
    this.touching = touching;
    this.sank = Math.max(this.sank * Math.exp(-dt * 4), -this.velocity.value.y);
    WAKE.stir(s.position.x, s.position.z, stirred, time);
    AIR.drip(s.position, Math.max(touching ? 1 : stirred >= 1 ? 0.75 : wash * 0.45, underFall(s.position)), dt);

    // Rain runs back along the wings and streams off their ends
    this.wetOwed = Math.min(this.wetOwed + dt * AIR.rain.value * 70, 12);
    for (; this.wetOwed >= 1; this.wetOwed--) {
      const tip = tips[Math.random() < 0.5 ? 0 : 1]!, share = Math.random() * 0.75;
      this.splash(tip.x + (s.position.x - tip.x) * share, tip.y + (s.position.y - tip.y) * share, tip.z + (s.position.z - tip.z) * share, 0.4, 0.4, 0.16, 0, 0.72);
    }

    // Vapour: air spills round the wingtips when the wings pull hard
    const pull = THREE.MathUtils.smoothstep(s.load, 1.35, 2.6) * 0.9 + THREE.MathUtils.smoothstep(pace, 45, 75) * 0.25;
    const strength = Math.min(1, pull) * THREE.MathUtils.smoothstep(pace, 14, 26);
    this.sinceTrail += dt;
    const fresh = this.sinceTrail >= TRAIL_STEP;
    if (fresh) this.sinceTrail = 0;
    this.trails.forEach((trail, i) => {
      if (fresh || !trail.points.length) {
        const spare = trail.points.length >= TRAIL ? trail.points.pop()! : new THREE.Vector3();
        if (trail.strength.length >= TRAIL) trail.strength.pop();
        trail.points.unshift(spare);
        trail.strength.unshift(strength);
      }
      trail.points[0]!.copy(tips[i]!);
    });
    this.drawRibbon(camera.position);
    this.warm.follow(THERMALS, camera.position);
    this.warm.update(time, camera);
  }

  /** out: metres per second away from the middle. along: how much of Vael's own speed it keeps. */
  private splash(x: number, y: number, z: number, spread: number, up: number, size: number, out = 0, along = 0.35): void {
    const i = this.drop = (this.drop + 1) % DROPS;
    const { value: v } = this.velocity;
    // Somewhere along the way since the last step, or fast flight would leave a row of dots
    const ago = Math.random() * this.passed;
    x -= v.x * ago;
    z -= v.z * ago;
    const off = () => (Math.random() - 0.5) * 2, turn = Math.random() * Math.PI * 2, [sin, cos] = [Math.sin(turn) * out, Math.cos(turn) * out];
    this.from.setXYZW(i, x + off() * spread, y, z + off() * spread, this.time.value - ago);
    this.speed.setXYZW(i, v.x * along + off() * 2.4 + sin, up * (0.5 + Math.random()), v.z * along + off() * 2.4 + cos, size * (0.6 + Math.random()));
    this.from.needsUpdate = this.speed.needsUpdate = true;
  }

  private makeSpray(): THREE.Object3D {
    const material = overSolid(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false })), torn = tornWater(), mist = vapour();
    const from = instancedBufferAttribute<'vec4'>(this.from, 'vec4'), speed = instancedBufferAttribute<'vec4'>(this.speed, 'vec4');
    const age = this.time.sub(from.w);
    const share = clamp(age.div(DROP_LIFE), 0, 1);
    // Air stops fine spray quickly; what is left hangs and sinks
    const slowed = age.mul(-2.2).exp().oneMinus().div(2.2);
    material.positionNode = from.xyz.add(vec3(speed.x, speed.y.mul(1.7), speed.z).mul(slowed)).sub(vec3(0, age.mul(age).mul(1.5), 0));
    // Each is drawn out and turned in a way of its own, or they would look like balls
    material.scaleNode = vec2(1.35, 0.85).mul(speed.w.mul(sqrt(share).mul(3.6).add(0.45)));
    material.rotationNode = from.w.mul(31).add(speed.x.mul(5));
    const place = uv().sub(0.5).mul(2), seed = varying(from.w.mul(3.7).add(speed.x)), old = varying(share);
    const disc = smoothstep(1, 0.1, length(place));
    // Drops and threads at first, which the air grinds to mist
    const drops = texture(torn, place.mul(0.3).add(vec2(seed, seed.mul(1.7)))), haze = texture(mist, place.mul(0.2).add(vec2(seed.mul(1.3), seed.mul(0.7))));
    const veil = disc.mul(smoothstep(disc.mul(-0.45).add(0.62), disc.mul(-0.45).add(1.1), haze.x.mul(0.75).add(haze.y.mul(0.35)))), wet = smoothstep(0.3, 0.85, drops.x.mul(0.5).add(drops.y).add(disc.mul(0.12)).sub(old.mul(0.2))).mul(disc).add(veil.mul(0.25));
    material.colorNode = LIGHT.white(positionWorld, normalize(positionWorld.sub(cameraPosition)) as THREE.Node<'vec3'>).mul(1.2);
    material.opacityNode = mix(wet, veil.mul(0.75), smoothstep(0.02, 0.4, old)).mul(varying(pow(share.oneMinus(), 1.3).mul(smoothstep(0, 0.05, share)))).mul(softly(0.6)).mul(0.62);
    const spray = new THREE.Sprite(material);
    spray.count = DROPS;
    spray.renderOrder = 4;
    return spray;
  }

  private makeRibbon(): THREE.Object3D {
    const corners = TRAIL * 2 * this.trails.length;
    this.ribbon.setAttribute('position', new THREE.BufferAttribute(new Float32Array(corners * 3), 3).setUsage(OFTEN));
    this.ribbon.setAttribute('look', new THREE.BufferAttribute(new Float32Array(corners * 2), 2).setUsage(OFTEN));
    const index: number[] = [];
    for (let t = 0; t < this.trails.length; t++) {
      for (let i = 0; i < TRAIL - 1; i++) {
        const a = (t * TRAIL + i) * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    this.ribbon.setIndex(index);
    const material = aloft(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    const look = attribute<'vec2'>('look', 'vec2');
    const wisps = mx_noise_float(positionWorld.mul(1.3)).mul(0.5).add(0.75);
    material.colorNode = LIGHT.white(positionWorld, normalize(positionWorld.sub(cameraPosition)) as THREE.Node<'vec3'>).mul(1.15);
    material.opacityNode = look.y.mul(smoothstep(4, 14, length(positionWorld.sub(cameraPosition)))).mul(look.x.abs().oneMinus().max(0).pow(1.5)).mul(wisps).mul(0.8).min(0.85);
    const mesh = new THREE.Mesh(this.ribbon, material);
    mesh.renderOrder = 4;
    return mesh;
  }

  private drawRibbon(eye: THREE.Vector3): void {
    const position = this.ribbon.attributes.position as THREE.BufferAttribute, look = this.ribbon.attributes.look as THREE.BufferAttribute;
    this.trails.forEach(({ points, strength }, t) => {
      for (let i = 0; i < TRAIL; i++) {
        const at = points[Math.min(i, points.length - 1)]!, after = points[Math.min(i + 1, points.length - 1)]!;
        const share = i / (TRAIL - 1);
        across.crossVectors(next.subVectors(after, at), toEye.subVectors(eye, at));
        if (across.lengthSq() < 1e-8) across.set(0, 1, 0);
        across.normalize().multiplyScalar(0.07 + share * 0.5);
        const shown = i < points.length ? strength[i]! * (1 - share) ** 1.3 * Math.min(1, i / 2) : 0;
        for (const side of [0, 1]) {
          const corner = (t * TRAIL + i) * 2 + side;
          world.copy(at).addScaledVector(across, side ? 1 : -1);
          position.setXYZ(corner, world.x, world.y, world.z);
          look.setXY(corner, side ? 1 : -1, shown);
        }
      }
    });
    position.needsUpdate = look.needsUpdate = true;
  }

  private makeMotes(): THREE.Object3D {
    const material = aloft(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    const seed = vec3(hash(instanceIndex), hash(instanceIndex.add(7919)), hash(instanceIndex.add(15013)));
    // The same specks repeat in boxes around the camera, so there are always some near and none are ever moved by hand
    const near = mod(seed.mul(MOTE_BOX).sub(cameraPosition).add(vec3(this.time.mul(3), this.time.mul(-0.4), this.time.mul(1.4))), MOTE_BOX).sub(MOTE_BOX / 2);
    const way = normalize(this.velocity);
    const side = normalize(cross(way, near).add(vec3(0, 1e-4, 0)));
    const stretch = length(this.velocity).mul(0.022).add(0.05);
    material.positionNode = cameraPosition.add(near).add(way.mul(positionGeometry.x.mul(stretch))).add(side.mul(positionGeometry.y.mul(0.022)));
    const away = varying(length(near));
    material.colorNode = LIGHT.white(positionWorld, normalize(positionWorld.sub(cameraPosition)) as THREE.Node<'vec3'>);
    material.opacityNode = smoothstep(3, 9, away).mul(smoothstep(MOTE_BOX / 2, MOTE_BOX / 4, away)).mul(this.rush).mul(0.3)
      .mul(float(1).sub(uv().x.sub(0.5).abs().mul(2)));
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, MOTES);
    const still = new THREE.Matrix4();
    for (let i = 0; i < MOTES; i++) mesh.setMatrixAt(i, still);
    mesh.renderOrder = 4;
    return mesh;
  }

  /** Rain in a box round the camera. At speed it comes at the eye in long streaks. */
  private makeRain(): THREE.Object3D {
    const material = aloft(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    const seed = vec3(hash(instanceIndex), hash(instanceIndex.add(6151)), hash(instanceIndex.add(12289)));
    const falls = vec3(AIR.wind.x, float(-FALL), AIR.wind.y).toVar();
    const near = mod(seed.mul(RAIN_BOX).sub(cameraPosition).add(falls.mul(this.time)), RAIN_BOX).sub(RAIN_BOX / 2).toVar();
    const rush = falls.sub(this.velocity).toVar(), way = normalize(rush), side = normalize(cross(way, near).add(vec3(0, 1e-4, 0))), away = varying(length(near));
    material.positionNode = cameraPosition.add(near).add(way.mul(positionGeometry.x.mul(length(rush).mul(0.026).add(0.12)))).add(side.mul(positionGeometry.y.mul(max(length(near).mul(0.0016), 0.007))));
    material.colorNode = LIGHT.white(positionWorld, normalize(positionWorld.sub(cameraPosition)) as THREE.Node<'vec3'>).mul(1.5).add(fireOn(positionWorld as THREE.Node<'vec3'>).mul(0.5));
    // A shower comes in sheets
    const sheet = AIR.gust(cameraPosition.add(near).xz as THREE.Node<'vec2'>).mul(0.7).add(0.45);
    material.opacityNode = smoothstep(1.2, 5, away).mul(smoothstep(RAIN_BOX / 2, RAIN_BOX / 5, away)).mul(AIR.rain).mul(varying(sheet)).mul(0.34).mul(float(1).sub(uv().x.sub(0.5).abs().mul(2)));
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, RAIN), still = new THREE.Matrix4();
    for (let i = 0; i < RAIN; i++) mesh.setMatrixAt(i, still);
    mesh.renderOrder = 4;
    this.rain = mesh;
    return mesh;
  }
}

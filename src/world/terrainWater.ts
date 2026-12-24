import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, float, instancedBufferAttribute, length, mix, mx_noise_float, normalize, positionLocal, positionWorld, smoothstep, uniform, uv, varying, vec2, vec3,
} from 'three/tsl';
import { AIR } from '../light/worldField';
import { rng } from './noise';
import type { Placement } from './assets';
import type { Shore } from './shore';
import { LIGHT } from '../light/surroundings';
import { SWELL } from '../rendering/sea';

/** A path from the lip to the foot, already clear of the rock. Worked out by scatter.py. */
export interface Fall {
  width: number;
  path: [number, number, number][];
}

export interface Water {
  object: THREE.Object3D;
  update(time: number): void;
}

const COLUMNS = 3;
const LAYERS = 2;
const ROWS = 20;

/** Every waterfall as one mesh of falling sheets, and one set of mist puffs. */
export function buildFalls(falls: { fall: Fall; at: Placement }[]): Water {
  const time = uniform(0);
  const random = rng(31);
  const position: number[] = [], normal: number[] = [], map: number[] = [], life: number[] = [], index: number[] = [];
  const puffs: number[] = [], puffLook: number[] = [];
  const helper = new THREE.Object3D();
  const [p, side, ahead] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

  for (const { fall, at } of falls) {
    helper.position.set(...at.position);
    helper.rotation.set(0, at.turn ?? 0, 0);
    const scale = at.scale ?? 1;
    if (typeof scale === 'number') helper.scale.setScalar(scale);
    else helper.scale.set(...scale);
    helper.updateMatrix();
    const curve = new THREE.CatmullRomCurve3(fall.path.map((v) => new THREE.Vector3(...v).applyMatrix4(helper.matrix)));
    const drop = curve.getLength();
    const width = fall.width * helper.scale.x;
    const points = curve.getSpacedPoints(ROWS);
    ahead.subVectors(points[ROWS]!, points[0]!).setY(0).normalize();
    side.set(-ahead.z, 0, ahead.x);
    const offset = random() * 100;
    // Water that reaches the sea arrives whole. Off an isle it breaks into mist before the clouds.
    const arrives = points[ROWS]!.y < 25 ? 1 : 0;

    for (let layer = 0; layer < LAYERS; layer++) {
      const first = position.length / 3;
      for (let r = 0; r <= ROWS; r++) {
        const t = r / ROWS;
        // Water narrows as it speeds up off the lip, then breaks into a wide veil.
        const wide = width * (1 + 1.1 * t ** 0.8 + layer * 0.6 * Math.sqrt(t));
        for (let c = 0; c <= COLUMNS; c++) {
          const s = c / COLUMNS - 0.5;
          p.copy(points[r]!).addScaledVector(side, s * wide).addScaledVector(ahead, (0.25 - s * s) * wide * 0.5 + layer * 1.6);
          position.push(p.x, p.y, p.z);
          normal.push(ahead.x * 0.8 + side.x * s, 0.45, ahead.z * 0.8 + side.z * s);
          map.push((s + 0.5) * width * 0.35 + layer * 7 + offset, t * drop);
          life.push(c / COLUMNS, t, layer, arrives);
        }
      }
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLUMNS; c++) {
          const a = first + r * (COLUMNS + 1) + c, b = a + COLUMNS + 1;
          index.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
    }
    // Spray clings to the lower half and piles up at the foot.
    for (let k = 0; k < 26; k++) {
      const t = k < 14 ? 1 - random() * 0.14 : 1 - random() ** 1.5 * 0.6;
      p.copy(curve.getPointAt(Math.max(t, 0))).addScaledVector(side, (random() - 0.5) * width * (k < 14 ? 3.2 : 1.4)).addScaledVector(ahead, random() * width * 0.8);
      puffs.push(p.x, p.y, p.z);
      puffLook.push(width * (1.6 + random() * 2.4) * (0.4 + t), random() * 50, k < 14 ? 0.2 : 0.11);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(map, 2));
  geometry.setAttribute('life', new THREE.Float32BufferAttribute(life, 4));
  geometry.setIndex(index);

  const at = varying(attribute<'vec4'>('life', 'vec4'));
  // Streaks stretch and speed up with the fall. Two speeds sliding over each other look like tearing water.
  const run = uv().y.add(at.y.mul(at.y).mul(40));
  const strand = mx_noise_float(vec3(uv().x.mul(2.4), run.mul(0.035).sub(time.mul(0.9)), at.z.mul(9)));
  const thread = mx_noise_float(vec3(uv().x.mul(7), run.mul(0.09).sub(time.mul(1.7)), at.z.mul(9).add(4)));
  const clots = mx_noise_float(vec3(uv().x.mul(0.8), run.mul(0.05).sub(time.mul(1.25)), at.z.mul(9).add(8)));
  const body = strand.mul(0.5).add(thread.mul(0.32)).add(clots.mul(0.3)).add(0.5);
  // The sides fray into separate strands.
  const fray = mx_noise_float(vec3(at.x.mul(5).add(at.z.mul(3)), run.mul(0.02).sub(time.mul(0.8)), uv().x.mul(0.05)));
  const rim = smoothstep(0.02, 0.42, float(0.5).sub(at.x.sub(0.5).abs()).add(fray.mul(0.16)));
  const veil = mix(float(1.05), float(0.62), at.y);
  const water = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.6 });
  const view = normalize(positionWorld.sub(cameraPosition));
  // White water is full of air: light goes in on every side, so it is bright in any shade, and its hollows are only a little darker and greener
  water.colorNode = vec3(0, 0, 0);
  water.emissiveNode = LIGHT.white(positionWorld, view as THREE.Node<'vec3'>).mul(mix(vec3(0.42, 0.58, 0.6), vec3(1.12, 1.12, 1.1), smoothstep(0.25, 0.8, body)));
  water.opacityNode = smoothstep(0.12, 0.72, body.mul(rim).mul(veil).add(rim.mul(0.08)))
    .mul(float(1).sub(smoothstep(0.66, 1, at.y).mul(at.w.oneMinus()))).mul(smoothstep(0, 0.02, at.y)).mul(0.94);
  // The further it has fallen, the more the wind has of it
  const fallen = attribute<'vec4'>('life', 'vec4').y;
  water.positionNode = positionLocal.add(AIR.carried(positionLocal, fallen.mul(fallen).mul(0.42) as THREE.Node<'float'>));
  const sheets = new THREE.Mesh(geometry, water);
  sheets.renderOrder = 2;

  const mist = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
  const centre = new THREE.InstancedBufferAttribute(new Float32Array(puffs), 3);
  const look = instancedBufferAttribute<'vec3'>(new THREE.InstancedBufferAttribute(new Float32Array(puffLook), 3), 'vec3');
  // Each puff is thrown up, swells and drifts off down the wind before the next one takes its place
  const foot = instancedBufferAttribute<'vec3'>(centre, 'vec3'), age = time.mul(0.11).add(look.y).fract();
  mist.positionNode = foot.add(vec3(0, age.mul(look.x).mul(0.4).sub(3), 0)).add(AIR.carried(foot, age.mul(2.1) as THREE.Node<'float'>));
  mist.scaleNode = vec2(look.x.mul(age.mul(0.9).add(0.6)));
  const disc = float(1).sub(smoothstep(0, 0.5, length(uv().sub(0.5))));
  const wisps = mx_noise_float(vec3(uv().mul(3.2).add(varying(look.y)), time.mul(0.25))).mul(0.5).add(0.55);
  mist.colorNode = LIGHT.white(positionWorld, view as THREE.Node<'vec3'>);
  mist.opacityNode = disc.mul(disc).mul(wisps).mul(varying(look.z.mul(smoothstep(0, 0.18, age)).mul(smoothstep(1, 0.45, age)).mul(1.5)));
  const spray = new THREE.Sprite(mist);
  spray.count = puffs.length / 3;
  spray.frustumCulled = false;
  spray.renderOrder = 3;

  const object = new THREE.Group();
  object.add(sheets, spray);
  return {
    object,
    update: (t) => void (time.value = t),
  };
}

/** Metres of waterline for each spot where waves break. */
const BREAK_EVERY = 13;

/** Spray thrown up where swells hit the rocks. Each spot bursts, hangs and falls back in its own time. */
export function buildSurf({ line }: Shore): Water {
  const time = uniform(0);
  const random = rng(83);
  const where: number[] = [], look: number[] = [];
  let left = random() * BREAK_EVERY;
  for (let i = 0; i < line.length; i += 4) {
    const dx = line[i + 2]! - line[i]!, dz = line[i + 3]! - line[i + 1]!;
    const run = Math.hypot(dx, dz);
    for (; left < run; left += BREAK_EVERY * (0.4 + random() * 1.2)) {
      const out = 1.5 + random() * 3;
      where.push(line[i]! + (dx * left - dz * out) / run, 0, line[i + 1]! + (dz * left + dx * out) / run);
      // Size, seed, seconds between bursts, height. Most are small; a few are tall.
      const power = 0.35 + random() ** 3;
      look.push(11 + power * 13, random() * 60, 4.5 + random() * 4, 2 + power * 8);
    }
    left -= run;
  }
  const at = instancedBufferAttribute<'vec3'>(new THREE.InstancedBufferAttribute(new Float32Array(where), 3), 'vec3');
  const spot = instancedBufferAttribute<'vec4'>(new THREE.InstancedBufferAttribute(new Float32Array(look), 4), 'vec4');
  const age = time.add(spot.y.mul(7)).div(spot.z).fract();
  const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
  // Up fast, down slowly, spreading as it goes
  const lift = smoothstep(0, 0.14, age).mul(float(1).sub(smoothstep(0.2, 0.75, age).mul(0.85)));
  material.positionNode = at.add(vec3(0, lift.mul(spot.w).mul(SWELL).mul(0.75), 0));
  material.scaleNode = vec2(spot.x.mul(age.mul(0.7).add(0.55)), spot.x.mul(lift.mul(0.4).add(0.3)));
  const now = varying(age), seed = varying(spot.y);
  const from = uv().sub(0.5);
  const drops = mx_noise_float(vec3(uv().mul(vec2(6.5, 5)).add(vec2(seed, now.mul(1.6))), seed)).mul(0.6)
    .add(mx_noise_float(vec3(uv().mul(17).add(seed), now.mul(4))).mul(0.4)).add(0.5);
  const shape = float(1).sub(smoothstep(0, 0.5, length(from)));
  const strength = smoothstep(0, 0.06, now).mul(float(1).sub(smoothstep(0.22, 0.8, now)));
  material.colorNode = LIGHT.white(positionWorld, normalize(positionWorld.sub(cameraPosition)) as THREE.Node<'vec3'>);
  material.opacityNode = smoothstep(0.12, 0.95, drops.mul(shape).mul(1.5)).mul(strength).mul(0.72);
  const spray = new THREE.Sprite(material);
  spray.count = where.length / 3;
  spray.frustumCulled = false;
  spray.renderOrder = 3;
  return { object: spray, update: (t) => void (time.value = t) };
}

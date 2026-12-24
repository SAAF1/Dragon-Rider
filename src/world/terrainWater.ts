import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, dot, float, instancedBufferAttribute, length, max, mix, mx_noise_float, normalize, positionWorld, pow, smoothstep, uniform, uv, varying, vec2, vec3,
} from 'three/tsl';
import { rng } from './noise';
import type { Placement } from './assets';
import { SUN } from '../rendering/sun';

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
  const { direction: sun, colour: sunColour } = SUN;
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
  const towardsSun = pow(max(dot(view, sun), 0), 4);
  water.colorNode = mix(vec3(0.42, 0.6, 0.62), vec3(0.9, 0.95, 0.96), smoothstep(0.3, 0.8, body));
  water.emissiveNode = vec3(0.75, 0.88, 0.92).mul(0.07).add(sunColour.mul(towardsSun.mul(0.09))).mul(body);
  water.opacityNode = smoothstep(0.12, 0.72, body.mul(rim).mul(veil).add(rim.mul(0.08)))
    .mul(float(1).sub(smoothstep(0.66, 1, at.y).mul(at.w.oneMinus()))).mul(smoothstep(0, 0.02, at.y)).mul(0.94);
  const sheets = new THREE.Mesh(geometry, water);
  sheets.renderOrder = 2;

  const mist = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
  const centre = new THREE.InstancedBufferAttribute(new Float32Array(puffs), 3);
  const look = instancedBufferAttribute<'vec3'>(new THREE.InstancedBufferAttribute(new Float32Array(puffLook), 3), 'vec3');
  mist.positionNode = instancedBufferAttribute<'vec3'>(centre, 'vec3').add(vec3(0, time.mul(0.12).add(look.y).fract().mul(-6), 0));
  mist.scaleNode = vec2(look.x);
  const disc = float(1).sub(smoothstep(0, 0.5, length(uv().sub(0.5))));
  const wisps = mx_noise_float(vec3(uv().mul(3.2).add(varying(look.y)), time.mul(0.25))).mul(0.5).add(0.55);
  mist.colorNode = vec3(0.62, 0.66, 0.68).add(sunColour.mul(towardsSun.mul(0.12).add(0.035)));
  mist.opacityNode = disc.mul(disc).mul(wisps).mul(varying(look.z));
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

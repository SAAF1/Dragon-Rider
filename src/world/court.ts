import * as THREE from 'three/webgpu';
import { abs, attribute, cameraPosition, float, fract, length, mix, mx_noise_float, normalize, normalWorldGeometry, positionWorld, pow, smoothstep, texture, transformNormalToView, vec2, vec3 } from 'three/tsl';
import { AIR } from '../light/worldField';
import { loadTexture } from '../rendering/ktx2';
import { rng } from './noise';

/**
 * The floor of the academy's amphitheatre: a round court of flagstones on a wall that goes down to the rock, with the
 * three rings laid into it in brass. Riders land over its open edge, which faces the great rings (+z).
 */
export const COURT = { radius: 38, /** Metres of open edge, in the middle of the south side. */ gate: 20, deep: 20 };

/** What a corner is made of: tint 0..1, brass 0 or 1, and how sheltered it is. */
export class Mason {
  readonly position: number[] = [];
  readonly look: number[] = [];

  /** Two triangles, corners counter-clockwise as seen from outside. */
  quad(corners: readonly THREE.Vector3[], tint: number, brass: number, open: readonly number[]): void {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const c = corners[i]!;
      this.position.push(c.x, c.y, c.z);
      this.look.push(tint, brass, open[i]!);
    }
  }

  /** A stone between two radii and two angles, its top at height top, with worn edges. seen: of a floor only the tops show, of a wall only the outside. */
  wedge(r0: number, r1: number, a0: number, a1: number, top: number, thick: number, tint: number, brass = 0, joint = 0.022, seen: 'all' | 'floor' | 'wall' = 'all'): void {
    const at = (r: number, a: number, y: number) => new THREE.Vector3(Math.sin(a) * r, y, Math.cos(a) * r);
    const parts = Math.max(1, Math.round((a1 - a0) / 0.12)), worn = brass ? 0.012 : seen === 'floor' ? 0.024 : 0.045, plain = seen === 'floor' && !brass && r0 > 24;
    const [ro, ri] = [r1 - joint, r0 + joint], gap = joint / Math.max((r0 + r1) / 2, 0.5), rim = worn / Math.max((r0 + r1) / 2, 0.5);
    const [from, to] = [a0 + gap, a1 - gap];
    if (plain) {
      // So far out few come near enough to see worn edges
      const h = worn / 2;
      return this.quad([at(ri + h, from + rim / 2, top), at(ro - h, from + rim / 2, top), at(ro - h, to - rim / 2, top), at(ri + h, to - rim / 2, top)], tint, brass, [1, 1, 1, 1]);
    }
    for (let i = 0; i < parts; i++) {
      const s = from + ((to - from) * i) / parts, e = from + ((to - from) * (i + 1)) / parts;
      // The top lies inside the worn edge
      const [ts, te] = [i ? s : s + rim, i < parts - 1 ? e : e - rim];
      if (seen !== 'wall') this.quad([at(ri + worn, ts, top), at(ro - worn, ts, top), at(ro - worn, te, top), at(ri + worn, te, top)], tint, brass, [1, 1, 1, 1]);
      this.quad([at(ro - worn, ts, top), at(ro, s, top - worn), at(ro, e, top - worn), at(ro - worn, te, top)], tint, brass, [1, 0.75, 0.75, 1]);
      if (seen !== 'wall') this.quad([at(ri, s, top - worn), at(ri + worn, ts, top), at(ri + worn, te, top), at(ri, e, top - worn)], tint, brass, [0.75, 1, 1, 0.75]);
      if (seen !== 'floor') this.quad([at(ro, s, top - worn), at(ro, s, top - thick), at(ro, e, top - thick), at(ro, e, top - worn)], tint, brass, [0.7, 0.15, 0.15, 0.7]);
      if (seen === 'all') this.quad([at(ri, s, top - thick), at(ri, s, top - worn), at(ri, e, top - worn), at(ri, e, top - thick)], tint, brass, [0.15, 0.7, 0.7, 0.15]);
    }
    for (const [a, inner, side] of [[from, from + rim, 1], [to, to - rim, -1]] as const) {
      const edge = [at(ri, a, top - worn), at(ro, a, top - worn), at(ro - worn, inner, top), at(ri + worn, inner, top)];
      const face = [at(ri, a, top - thick), at(ro, a, top - thick), at(ro, a, top - worn), at(ri, a, top - worn)];
      if (seen !== 'wall') this.quad(side > 0 ? edge : edge.reverse(), tint, brass, [0.75, 0.75, 1, 1]);
      if (seen === 'all') this.quad(side > 0 ? face : face.reverse(), tint, brass, [0.15, 0.15, 0.7, 0.7]);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('look', new THREE.Float32BufferAttribute(this.look, 3));
    g.setIndex(Array.from({ length: this.position.length / 3 }, (_, i) => i));
    g.computeVertexNormals();
    return g;
  }
}

function layFloor(): THREE.BufferGeometry {
  const m = new Mason(), random = rng(41), { radius, gate, deep } = COURT, TAU = Math.PI * 2;
  // Earth and moss show between the stones
const rim = (i: number) => new THREE.Vector3(Math.sin((i / 24) * TAU) * radius, -0.05, Math.cos((i / 24) * TAU) * radius);
  for (let i = 0; i < 24; i += 2) m.quad([new THREE.Vector3(0, -0.05, 0), rim(i), rim(i + 1), rim(i + 2)], 0.12, 0, [0.35, 0.35, 0.35, 0.35]);
  let r = 0.9;
  m.wedge(0.05, r, 0, TAU, 0, 0.1, 0.62, 0, 0);
  for (let ring = 0; r < radius - 0.2; ring++) {
    // Every sixth ring is a narrow dark band
    const band = ring % 6 === 5, wide = Math.min(band ? 0.55 : 1.25 + random() * 0.7, radius - r), long = band ? 1.1 : 1.5 + random() * 1.1;
    const n = Math.max(6, Math.round((TAU * (r + wide / 2)) / long)), turn = random() * TAU;
    for (let i = 0, a = turn; i < n; i++) {
      const next = i === n - 1 ? turn + TAU : turn + ((i + 1 + (random() - 0.5) * 0.4) / n) * TAU;
      m.wedge(r, r + wide, a, next, (random() - 0.5) * 0.022, 0.1, (band ? 0.2 : 0.5) + (random() - 0.5) * 0.28, 0, 0.022, 'floor');
      a = next;
    }
    r += wide;
  }
  // The three rings
  const ringAt = (x: number, z: number, size: number) => {
    const inlay = new Mason();
    inlay.wedge(size - 0.17, size + 0.17, 0, TAU, 0.022, 0.05, 0.5, 1, 0);
    for (let i = 0; i < inlay.position.length; i += 3) m.position.push(inlay.position[i]! + x, inlay.position[i + 1]!, inlay.position[i + 2]! + z);
    m.look.push(...inlay.look);
  };
  ringAt(-3.3, 0, 4.7); ringAt(3.3, 0, 4.7); ringAt(0, 0, 3.9);
  // The wall below, course by course, each a hand's breadth further out
  for (let c = 0, y = -0.28; y > -deep; c++) {
    const tall = c ? 1.6 + random() * 0.6 : 0.62, out = radius + 0.55 - (c ? 0.32 : 0) + c * 0.05, n = c ? 52 : 60, turn = random();
    for (let i = 0; i < n; i++) m.wedge(out - 1.3, out + (random() - 0.5) * 0.07, turn + (i / n) * TAU, turn + ((i + 1) / n) * TAU, y + (c ? 0 : 0.3), tall, 0.42 + random() * 0.26, 0, 0.018, 'wall');
    y -= tall - (c ? 0 : 0.3);
  }
  // A parapet, open where riders come in and where the seats begin
  const half = gate / 2 / radius;
  for (const side of [-1, 1]) {
    const from = half, to = 1.62, n = 24;
    for (let i = 0; i < n; i++) {
      const a = from + ((to - from) * i) / n, b = from + ((to - from) * (i + 1)) / n, post = i % 6 === 0;
      const [x, y] = side > 0 ? [a, b] : [-b, -a];
      m.wedge(radius - (post ? 0.75 : 0.55), radius + (post ? 0.2 : 0.05), x, y, post ? 1.35 : 0.82 + random() * 0.03, post ? 1.4 : 0.9, 0.5 + (random() - 0.5) * 0.24);
      m.wedge(radius - (post ? 0.85 : 0.68), radius + (post ? 0.3 : 0.18), x, y, post ? 1.55 : 0.98, 0.17, 0.62 + (random() - 0.5) * 0.16);
    }
  }
  return m.build();
}

/** The court from far off: a floor and the wall that carries it. */
function plain(): THREE.BufferGeometry {
  const m = new Mason(), TAU = Math.PI * 2, n = 40;
  for (let i = 0; i < n; i++) m.wedge(0.05, COURT.radius + 0.4, (i / n) * TAU, ((i + 1) / n) * TAU, 0, COURT.deep, 0.5, 0, 0);
  return m.build();
}

/** Pale worn limestone, moss in every joint, brass that many feet have polished. */
export async function stone(): Promise<THREE.Material> {
  const [colour, relief, fine, moss] = await Promise.all(['terrain_rock_colour', 'terrain_rock_normal', 'terrain_grain', 'terrain_moss'].map(loadTexture)) as [THREE.Texture, THREE.Texture, THREE.Texture, THREE.Texture];
  const look = attribute<'vec3'>('look', 'vec3'), n = normalWorldGeometry, sharp = pow(abs(n), vec3(6)), w = sharp.div(sharp.x.add(sharp.y).add(sharp.z));
  // Each stone was cut from another part of the quarry
  const shift = look.x.mul(vec2(37, 53)), p = positionWorld, crossed = fract(look.x.mul(91)).greaterThan(0.5);
  const top = crossed.select(p.zx, p.xz) as unknown as THREE.Node<'vec2'>;
  const lay = (map: THREE.Texture, metres: number) => texture(map, p.zy.div(metres).add(shift)).mul(w.x).add(texture(map, top.div(metres).add(shift)).mul(w.y)).add(texture(map, p.xy.div(metres).add(shift)).mul(w.z));
  const broad = lay(colour, 11).rgb, lean = lay(relief, 11).xy.mul(2).sub(1), grain = lay(fine, 1.4);
  const grey = broad.dot(vec3(0.2126, 0.7152, 0.0722)), wide = mx_noise_float(p.mul(0.21)), mid = mx_noise_float(p.mul(1.7));
  // The middle of the court has been walked pale and smooth
  const trodden = smoothstep(0.2, -0.5, wide).mul(smoothstep(0.7, 0.98, n.y));
  const pale = mix(mix(vec3(grey), broad, 0.5), vec3(0.17, 0.165, 0.155), 0.62).mul(vec3(2.35, 2.2, 1.95)).mul(look.x.mul(0.9).add(0.55)).mul(grain.b.mul(0.55).add(0.7)).mul(trodden.mul(0.22).add(0.95));
  const green = smoothstep(0.52, 0.8, look.z.oneMinus().mul(0.85).add(wide.mul(0.45)).add(mid.mul(0.2)).add(0.1).add(grain.b.sub(0.5).mul(0.4))).mul(look.y.oneMinus());
  const wet = AIR.soaked(n.y as THREE.Node<'float'>, look.z as unknown as THREE.Node<'float'>).toVar();
  const material = new THREE.MeshStandardNodeMaterial();
  const rubbed = smoothstep(-0.2, 0.5, mid.add(grain.b.sub(0.5)));
  const brass = mix(vec3(0.24, 0.17, 0.07), vec3(0.95, 0.58, 0.16), rubbed);
  const mossy = texture(moss, p.xz.div(1.1)).rgb.mul(vec3(0.62, 0.68, 0.42));
  material.colorNode = mix(mix(pale, mossy, green.mul(0.9)), brass, look.y).mul(look.z.mul(0.5).add(0.5)).mul(wet.mul(0.42).oneMinus());
  material.metalnessNode = look.y.mul(0.45);
  material.roughnessNode = mix(mix(float(0.93).sub(grain.b.mul(0.2)).sub(trodden.mul(0.12)), float(0.97), green), float(0.55).sub(rubbed.mul(0.22)), look.y).mul(wet.mul(0.55).oneMinus());
  material.aoNode = look.z;
  // Relief fades where it would only flicker
  const near = smoothstep(90, 12, length(p.sub(cameraPosition)));
  const push = vec3(lean.x, 0, lean.y).mul(0.2).add(vec3(grain.x.sub(0.5), 0, grain.y.sub(0.5)).mul(0.4)).mul(look.y.mul(0.8).oneMinus()).mul(near);
  material.normalNode = transformNormalToView(normalize(n.add(push.sub(n.mul(push.dot(n))))));
  return material;
}

export async function buildCourt(at: THREE.Vector3): Promise<{ object: THREE.Group; choose(camera: THREE.Camera): void }> {
  const object = new THREE.Group();
  object.position.copy(at);
  const floor = new THREE.Mesh(layFloor(), await stone());
  floor.receiveShadow = true;
  // From half a kilometre away the stones are smaller than a pixel
  const far = new THREE.Mesh(plain(), floor.material);
  far.visible = false;
  // For feet, claws and wings: a plain drum, and the parapet as it is drawn is low enough to forgive
  const drum = new THREE.CylinderGeometry(COURT.radius + 0.5, COURT.radius + 1.2, COURT.deep, 72, 1).translate(0, -COURT.deep / 2, 0);
  const solid = new THREE.Mesh(drum);
  solid.visible = false;
  solid.userData.solid = true;
  object.add(floor, far, solid);
  return { object, choose: (camera: THREE.Camera) => { floor.visible = !(far.visible = camera.position.distanceTo(at) > 700); } };
}

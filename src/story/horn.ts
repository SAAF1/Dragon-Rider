import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HERO_LAYER } from '../rendering/atmosphere';
import type { Actor } from '../characters/actor';

const [near, far, up] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(0, 1, 0)];

/** Halvard's great brass horn. It lies in both hands: the mouthpiece behind the right one, the bell well ahead of the left. +z runs to the bell. */
export class Horn {
  readonly object = new THREE.Group();

  constructor() {
    const curve = new THREE.CatmullRomCurve3([[0, -0.02, -0.24], [0, -0.012, -0.05], [0, 0, 0.16], [0, 0.045, 0.4], [0, 0.15, 0.62], [0, 0.29, 0.77]].map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    const rows = 40, round = 20, radius = (t: number) => 0.011 + 0.03 * t + 0.075 * t ** 5 + (t < 0.03 ? 0.007 : 0);
    const frames = curve.computeFrenetFrames(rows), at: number[] = [], index: number[] = [];
    const ring = (i: number, r: number) => {
      const p = curve.getPointAt(i / rows), n = frames.normals[i]!, b = frames.binormals[i]!;
      for (let k = 0; k <= round; k++) {
        const a = (k / round) * Math.PI * 2;
        at.push(p.x + r * (Math.cos(a) * n.x + Math.sin(a) * b.x), p.y + r * (Math.cos(a) * n.y + Math.sin(a) * b.y), p.z + r * (Math.cos(a) * n.z + Math.sin(a) * b.z));
      }
    };
    for (let i = 0; i <= rows; i++) ring(i, radius(i / rows));
    // Back into the bell: the inside
    for (let i = rows; i >= rows - 10; i--) ring(i, radius(i / rows) - 0.004);
    for (let j = 0; j < rows + 11; j++) for (let k = 0; k < round; k++) { const n = j * (round + 1) + k, m = n + round + 1; index.push(n, m, n + 1, m, m + 1, n + 1); }
    const shape = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3)).setIndex(index);
    shape.computeVertexNormals();
    const brass = new THREE.MeshStandardNodeMaterial({ color: 0xb08a45, metalness: 1, roughness: 0.32, side: THREE.DoubleSide });
    const leather = new THREE.MeshStandardNodeMaterial({ color: 0x3a2417, roughness: 0.9 });
    const pieces: Record<'brass' | 'leather', THREE.BufferGeometry[]> = { brass: [shape], leather: [] };
    // Bound with leather where the hands go, and ringed towards the bell
    for (const [t, long, material] of [[0.23, 0.1, 'leather'], [0.42, 0.1, 'leather'], [0.6, 0.014, 'brass'], [0.985, 0.012, 'brass']] as const) {
      const r = radius(t) + 0.004, band = new THREE.Object3D();
      band.position.copy(curve.getPointAt(t));
      band.lookAt(band.position.clone().add(curve.getTangentAt(t)));
      band.updateMatrix();
      const ring = new THREE.CylinderGeometry(r, r, long, 20, 1, long < 0.05).rotateX(Math.PI / 2).applyMatrix4(band.matrix);
      ring.deleteAttribute('uv');
      pieces[material].push(ring);
    }
    for (const [material, parts] of [[brass, pieces.brass], [leather, pieces.leather]] as const) this.object.add(new THREE.Mesh(mergeGeometries(parts), material));
    this.object.traverse((node) => { node.castShadow = node.receiveShadow = true; node.layers.enable(HERO_LAYER); });
    this.object.visible = false;
  }

  /** Into both hands of whoever blows it. */
  hold({ figure }: Actor): void {
    figure.socket('hand_R')?.getWorldPosition(near);
    figure.socket('hand_L')?.getWorldPosition(far);
    this.object.up.copy(up);
    this.object.position.copy(near);
    this.object.lookAt(far);
  }
}

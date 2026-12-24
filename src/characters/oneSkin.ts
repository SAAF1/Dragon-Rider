import * as THREE from 'three/webgpu';

export function skinsOf(node: THREE.Object3D): THREE.SkinnedMesh[] {
  const out: THREE.SkinnedMesh[] = [];
  node.traverse((n) => { if (n instanceof THREE.SkinnedMesh) out.push(n); });
  return out;
}

/** Several skins on the same bones as one geometry, for the bones of the first. keep: what to take along besides place and bones. */
export function oneSkin(parts: readonly THREE.SkinnedMesh[], keep: readonly ('normal' | 'uv')[]): THREE.BufferGeometry {
  const { skeleton } = parts[0]!, at: number[] = [], bones: number[] = [], weights: number[] = [], index: number[] = [], normal: number[] = [], uv: number[] = [];
  const p = new THREE.Vector3(), into = new THREE.Matrix4(), turn = new THREE.Matrix3();
  for (const { geometry: { attributes, index: triangles }, skeleton: own } of parts) {
    const read = (name: string) => attributes[name] as THREE.BufferAttribute;
    // Each part is packed into units of its own, which its bones undo. Undo them here, into the units of the first
    const place = own.bones.map((bone) => skeleton.bones.findIndex((b) => b.name === bone.name));
    into.copy(skeleton.boneInverses[place[0]!]!).invert().multiply(own.boneInverses[0]!);
    turn.getNormalMatrix(into);
    const start = at.length / 3;
    for (let i = 0; i < read('position').count; i++) {
      p.fromBufferAttribute(read('position'), i).applyMatrix4(into);
      at.push(p.x, p.y, p.z);
      for (let k = 0; k < 4; k++) { bones.push(place[read('skinIndex').getComponent(i, k)]!); weights.push(read('skinWeight').getComponent(i, k)); }
      if (keep.includes('normal')) { p.fromBufferAttribute(read('normal'), i).applyNormalMatrix(turn); normal.push(p.x, p.y, p.z); }
      if (keep.includes('uv')) uv.push(read('uv').getX(i), read('uv').getY(i));
    }
    for (let i = 0; i < triangles!.count; i++) index.push(start + triangles!.getX(i));
  }
  const out = new THREE.BufferGeometry().setIndex(index)
    .setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
    .setAttribute('skinIndex', new THREE.Uint16BufferAttribute(bones, 4))
    .setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  if (keep.includes('uv')) out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (keep.includes('normal')) out.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  else out.computeVertexNormals();
  return out;
}

/**
 * A level of a person whose face is a part of its own, put back together at rest, all in the material of the skin: for crowds. Without a face
 * in the model, the level as it is. The eyes find their small picture on the skin's texture, which faces.py puts there.
 */
export function wholeLevel(body: THREE.Object3D, name: string, level: number): THREE.SkinnedMesh {
  const main = skinsOf(body.getObjectByName(`${name}_LOD${level}`)!)[0]!, face = body.getObjectByName(`${name}_FACE${level}`);
  if (!face) return main;
  const [u, v, wide] = (JSON.parse(body.getObjectByName(`${name}_rig`)!.userData.eyes as string) as [number, number, number][])[0]!;
  const parts = skinsOf(face).filter((part) => (part.material as THREE.Material).name !== 'face_shade').map((part) => {
    if (!(part.material as THREE.Material).name.startsWith('face_')) return part;
    const from = part.geometry.attributes.uv as THREE.BufferAttribute, uv = new THREE.Float32BufferAttribute(new Float32Array(from.count * 2), 2);
    for (let i = 0; i < from.count; i++) uv.setXY(i, u + from.getX(i) * wide, 1 - v - (1 - from.getY(i)) * wide); // the file counts from the top
    // Mouths stay shut in a crowd, so nobody needs their teeth, which lie on the lowest strip of the picture
    const all = part.geometry.index!, index: number[] = [];
    for (let i = 0; i < all.count; i += 3) if (from.getY(all.getX(i)) < 0.91) index.push(all.getX(i), all.getX(i + 1), all.getX(i + 2));
    const small = new THREE.BufferGeometry().setIndex(index);
    for (const key of ['position', 'normal', 'skinIndex', 'skinWeight']) small.setAttribute(key, part.geometry.attributes[key]!);
    const moved = new THREE.SkinnedMesh(small.setAttribute('uv', uv), part.material);
    moved.bind(part.skeleton, part.bindMatrix);
    return moved;
  });
  const whole = new THREE.SkinnedMesh(oneSkin([main, ...parts], ['normal', 'uv']), main.material);
  whole.bind(main.skeleton, main.bindMatrix);
  return whole;
}

/** A skin on the bones of another, whatever units each came packed in. */
export function skinFor(first: THREE.SkinnedMesh, node: THREE.Object3D): THREE.SkinnedMesh {
  const part = skinsOf(node)[0]!, nothing = new THREE.SkinnedMesh(new THREE.BufferGeometry().setIndex([]), part.material);
  for (const key of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) nothing.geometry.setAttribute(key, new THREE.Float32BufferAttribute([], key === 'uv' ? 2 : key.startsWith('skin') ? 4 : 3));
  nothing.bind(first.skeleton, first.bindMatrix);
  const out = new THREE.SkinnedMesh(oneSkin([nothing, part], ['normal', 'uv']), part.material);
  out.bind(first.skeleton, first.bindMatrix);
  return out;
}

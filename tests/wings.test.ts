import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { Triangle, Vector3 } from 'three/webgpu';
import { beforeAll, describe, expect, it } from 'vitest';

/** A dragon's hatchling once lost its fingers and most of its skin at the second level of detail, which is the one its scenes show. Nothing but its area told. */
describe.each(['vael', 'vael_hatchling', 'ignis_maw', 'crimson_drake', 'cinder_blood'])('the wings of %s', (name) => {
  let doc: Document;
  /** Square metres of each material. */
  const areas = (level: number) => {
    const node = doc.getRoot().listNodes().find((n) => n.getName() === `${name}_LOD${level}`)!, out: Record<string, number> = {};
    const [x, y, z] = node.getSkin()!.getInverseBindMatrices()!.getElement(0, []) as [number, number, number], metres = Math.hypot(x, y, z);
    const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()], corners = new Triangle(a, b, c);
    for (const part of node.getMesh()!.listPrimitives()) {
      const at = part.getAttribute('POSITION')!, index = part.getIndices()!.getArray()!, kind = part.getMaterial()!.getName();
      for (let i = 0; i < index.length; i += 3) {
        [a, b, c].forEach((p, k) => p.fromArray(at.getElement(index[i + k]!, [])));
        out[kind] = (out[kind] ?? 0) + corners.getArea() * metres ** 2;
      }
    }
    return out;
  };
  beforeAll(async () => {
    await MeshoptDecoder.ready;
    doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read(`assets/processed/${name}.glb`);
  });
  it('keep their skin at every level of detail', () => {
    const near = areas(0), skin = Object.keys(near).find((n) => n.includes('membrane'))!;
    expect(skin).toBeDefined();
    for (const level of [1, 2]) expect(areas(level)[skin]! / near[skin]!, `level ${level}`).toBeGreaterThan(0.88);
  });
});

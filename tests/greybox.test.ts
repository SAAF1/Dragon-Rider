import { LatheGeometry, Vector2 } from 'three/webgpu';
import { expect, it } from 'vitest';
import { weldSeam } from '../src/world/greybox';

it('gives both sides of a seam the same normal, so displacement cannot open a crack', () => {
  const columns = 12;
  const rows = 3;
  const g = new LatheGeometry([new Vector2(1, 0), new Vector2(0.8, 1), new Vector2(0.9, 2)], columns);
  // Bend the normals apart first, as computeVertexNormals does on a displaced mesh.
  g.attributes.normal!.setXYZ(0, 1, 0, 0);
  weldSeam(g);
  const n = g.attributes.normal!;
  for (let row = 0; row < rows; row++) {
    const a = row;
    const b = columns * rows + row;
    for (const get of ['getX', 'getY', 'getZ'] as const) expect(n[get](a)).toBeCloseTo(n[get](b), 6);
  }
});

/** node pipeline/blender/compress.mjs in.glb out.glb: dedupe, WebP textures, Meshopt geometry. */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, textureCompress } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { statSync } from 'node:fs';
import sharp from 'sharp';

const [input, output] = process.argv.slice(2);
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder,
});
const doc = await io.read(input);
// Wing skin keeps its thickness in the metalness channel, which only the game's own shader reads.
for (const m of doc.getRoot().listMaterials()) if (m.getName().endsWith('_membrane')) m.setMetallicFactor(0);
await doc.transform(
  dedup(),
  // Keep empties (gear sockets) and attributes that game shaders read but glTF materials do not use.
  prune({ keepLeaves: true, keepAttributes: true }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 88 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write(output, doc);

let tris = 0;
for (const mesh of doc.getRoot().listMeshes()) {
  for (const p of mesh.listPrimitives()) tris += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
}
const mb = (f) => (statSync(f).size / 1048576).toFixed(2);
console.log(`${output.split('/').pop()}: ${tris} triangles in all LODs, ${mb(input)} MB -> ${mb(output)} MB`);

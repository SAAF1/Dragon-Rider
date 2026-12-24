/** node unpack.mjs in.glb out.glb: undo Meshopt and quantisation, so that Blender can read the shape and bones of a processed model. Its pictures are left out. */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization, KHRTextureBasisu } from '@gltf-transform/extensions';
import { dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';

const [input, output] = process.argv.slice(2);
await MeshoptDecoder.ready;
const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read(input);
await doc.transform(dequantize());
for (const picture of doc.getRoot().listTextures()) picture.dispose();
for (const e of doc.getRoot().listExtensionsUsed()) if (e instanceof EXTMeshoptCompression || e instanceof KHRMeshQuantization || e instanceof KHRTextureBasisu) e.dispose();
await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(output, doc);

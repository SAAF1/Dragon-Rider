/** node unpack.mjs in.glb out.glb: undo Meshopt and quantisation, so that Blender can read a processed model. */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dequantize, textureCompress } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';

const [input, output] = process.argv.slice(2);
await MeshoptDecoder.ready;
const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read(input);
await doc.transform(dequantize(), textureCompress({ encoder: sharp, targetFormat: 'png' }));
for (const e of doc.getRoot().listExtensionsUsed()) if (e instanceof EXTMeshoptCompression || e instanceof KHRMeshQuantization) e.dispose();
await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(output, doc);

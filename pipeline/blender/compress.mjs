/**
 * node pipeline/blender/compress.mjs in.glb out.glb: dedupe, Meshopt geometry, and textures that stay compressed on the GPU.
 *
 * in and out may be the same file. Textures that are KTX2 already are left as they are, so it does no harm to run it twice.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRTextureBasisu } from '@gltf-transform/extensions';
import { dedup, getTextureColorSpace, listTextureSlots, meshopt, prune } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { toKtx2Aside } from './ktx2.mjs';

/** Creatures that are never seen close up need no large textures; nor does roughness, except on the dragon. */
const largest = (name, slots) => (/^props_/.test(name) ? (slots.every((s) => !/baseColor|normal/.test(s)) ? 2048 : 4096) : /crag_|glimmer|silverfin/.test(name) || (!/^(skin|membrane)/.test(name) && slots.every((s) => !/baseColor|normal/.test(s))) ? 1024 : 2048);

/** Compressing a picture takes a minute, so each is done once and kept. The folder is not committed. */
const KEPT = new URL('../../.cache/ktx2/', import.meta.url);
async function kept(image, options) {
  const file = new URL(`${createHash('sha256').update(image).update(JSON.stringify(options)).digest('hex').slice(0, 32)}.ktx2`, KEPT);
  if (existsSync(file)) return new Uint8Array(readFileSync(file));
  const made = await toKtx2Aside(image, options);
  mkdirSync(KEPT, { recursive: true });
  writeFileSync(file, made);
  return made;
}

const [input, output] = process.argv.slice(2);
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder,
});
const before = statSync(input).size;
const doc = await io.read(input);
// Wing skin keeps its thickness in the metalness channel, which only the game's own shader reads.
for (const m of doc.getRoot().listMaterials()) if (m.getName().endsWith('_membrane')) m.setMetallicFactor(0);
await doc.transform(
  dedup(),
  // Keep empties (gear sockets) and attributes that game shaders read but glTF materials do not use.
  prune({ keepLeaves: true, keepAttributes: true }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
doc.createExtension(KHRTextureBasisu).setRequired(true);
for (const extension of doc.getRoot().listExtensionsUsed()) if (extension.extensionName === 'EXT_texture_webp') extension.dispose();
const plain = doc.getRoot().listTextures().filter((map) => map.getMimeType() !== 'image/ktx2');
const next = async () => {
  const map = plain.shift();
  if (!map) return;
  map.setImage(await kept(map.getImage(), { colour: getTextureColorSpace(map) === 'srgb', largest: largest(map.getName(), listTextureSlots(map)) })).setMimeType('image/ktx2');
  await next();
};
await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, next));
await io.write(output, doc);

let tris = 0;
for (const mesh of doc.getRoot().listMeshes()) {
  for (const p of mesh.listPrimitives()) tris += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
}
const mb = (f) => (statSync(f).size / 1048576).toFixed(2);
console.log(`${output.split('/').pop()}: ${tris} triangles in all LODs, ${(before / 1048576).toFixed(2)} MB -> ${mb(output)} MB`);

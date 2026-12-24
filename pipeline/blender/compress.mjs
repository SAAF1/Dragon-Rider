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

/**
 * Shapes come from Blender without normals, because it derives them without our own ones. Add how far the smooth normal turns with each shape:
 * that of the moved surface minus that of the surface at rest, both averaged over points that lie together.
 */
function turnNormals(primitive) {
  const targets = primitive.listTargets().filter((t) => t.getAttribute('POSITION') && !t.getAttribute('NORMAL'));
  if (!targets.length) return;
  const rest = primitive.getAttribute('POSITION').getArray(), own = primitive.getAttribute('NORMAL').getArray(), index = primitive.getIndices().getArray();
  const count = rest.length / 3, together = new Map(), first = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    // Points of the two lips lie together too, but face apart
    const key = [0, 1, 2].map((k) => Math.round(rest[i * 3 + k] * 2e5)).join() + [0, 1, 2].map((k) => Math.round(own[i * 3 + k] * 1.5)).join();
    if (!together.has(key)) together.set(key, i);
    first[i] = together.get(key);
  }
  const smooth = (at) => {
    const n = new Float64Array(count * 3), out = new Float32Array(count * 3);
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
      const [ux, uy, uz, vx, vy, vz] = [at[b] - at[a], at[b + 1] - at[a + 1], at[b + 2] - at[a + 2], at[c] - at[a], at[c + 1] - at[a + 1], at[c + 2] - at[a + 2]];
      const cross = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      for (const i of [index[t], index[t + 1], index[t + 2]]) for (let k = 0; k < 3; k++) n[first[i] * 3 + k] += cross[k];
    }
    for (let i = 0; i < count; i++) {
      const j = first[i] * 3, long = Math.hypot(n[j], n[j + 1], n[j + 2]) || 1;
      for (let k = 0; k < 3; k++) out[i * 3 + k] = n[j + k] / long;
    }
    return out;
  };
  const before = smooth(rest);
  for (const target of targets) {
    const by = target.getAttribute('POSITION').getArray();
    const after = smooth(rest.map((x, i) => x + by[i])), turned = new Float32Array(count * 3);
    for (let i = 0; i < count * 3; i += 3) {
      if (Math.abs(after[i] - before[i]) + Math.abs(after[i + 1] - before[i + 1]) + Math.abs(after[i + 2] - before[i + 2]) < 2e-3) continue;
      for (let k = 0; k < 3; k++) turned[i + k] = after[i + k] - before[i + k];
    }
    target.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(turned).setBuffer(primitive.getAttribute('POSITION').getBuffer()));
  }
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
for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) if (p.getAttribute('NORMAL')) turnNormals(p);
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

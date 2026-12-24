import * as THREE from 'three/webgpu';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

const urls = import.meta.glob<string>('/assets/processed/*.ktx2', { query: '?url', import: 'default', eager: true });

/** Feature names shared by three.js and WebGPU, with the WebGL extension that means the same. */
const FORMATS: Record<string, string> = {
  'texture-compression-astc': 'WEBGL_compressed_texture_astc',
  'texture-compression-etc2': 'WEBGL_compressed_texture_etc',
  'texture-compression-bc': 'EXT_texture_compression_bptc',
};

/**
 * Pick a format from what the browser offers. World parts are built without the renderer, so this asks the browser
 * directly, and only uses formats that work both on WebGPU and on the WebGL2 fallback.
 */
async function makeLoader(): Promise<KTX2Loader> {
  const gl = document.createElement('canvas').getContext('webgl2');
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  const adapter = await gpu?.requestAdapter().catch(() => null);
  const supported = (name: string) => {
    const extension = FORMATS[name];
    return !!extension && !!gl?.getExtension(extension) && (!adapter || adapter.features.has(name));
  };
  const probe = { isWebGPURenderer: true, hasFeature: supported } as unknown as THREE.WebGPURenderer;
  const loader = new KTX2Loader().detectSupport(probe);
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return loader;
}

let shared: Promise<KTX2Loader> | undefined;

/** For models with such textures inside. */
export const ktx2Loader = (): Promise<KTX2Loader> => (shared ??= makeLoader());

/** Load assets/processed/<name>.ktx2 as a tiling texture. Whether it holds colour or data is stored in the file. */
export async function loadTexture(name: string): Promise<THREE.Texture> {
  const url = urls[`/assets/processed/${name}.ktx2`];
  if (!url) throw new Error(`No processed texture called ${name}`);
  const map = await (await ktx2Loader()).loadAsync(url);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

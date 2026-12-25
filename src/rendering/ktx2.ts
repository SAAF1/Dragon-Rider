import * as THREE from 'three/webgpu';
import { inTurn } from '../core/turns';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

const urls = import.meta.glob<string>('/assets/processed/*.ktx2', { query: '?url', import: 'default', eager: true });

/** Feature names shared by three.js and WebGPU, with the WebGL extension that means the same. */
const FORMATS: Record<string, string> = {
  'texture-compression-astc': 'WEBGL_compressed_texture_astc',
  'texture-compression-etc2': 'WEBGL_compressed_texture_etc',
  'texture-compression-bc': 'EXT_texture_compression_bptc',
};

const NOTHING = new Uint8Array(0);

/** Once a texture is on the graphics card, its pixels in main memory are only a second copy. It cannot be uploaded again after that. */
export function letGo<T extends THREE.Texture>(texture: T): T {
  texture.onUpdate = () => {
    texture.onUpdate = null;
    texture.mipmaps = (texture as unknown as THREE.CompressedTexture).mipmaps!.map(({ width, height }) => ({ width, height, data: NOTHING })) as typeof texture.mipmaps;
  };
  return texture;
}

/** Seconds without a texture to unpack after which the workers go. Their memory grows with the largest texture and never shrinks: some 20 MB each. */
const IDLE = 4;

/** Textures in files of their own and those inside models all come through parse(). */
class Loader extends KTX2Loader {
  private busy = 0;
  private going?: ReturnType<typeof setTimeout>;

  override parse(buffer: ArrayBuffer, onLoad: (texture: THREE.CompressedTexture) => void, onError?: (error: unknown) => void): void {
    this.busy++;
    clearTimeout(this.going);
    let over = false;
    const done = () => {
      if (over) return;
      over = true;
      // New ones start by themselves when there is work again
      if (!--this.busy) this.going = setTimeout(() => this.workerPool.dispose(), IDLE * 1000);
    };
    super.parse(buffer, (texture) => { done(); onLoad(letGo(texture)); }, (error) => { done(); onError?.(error); });
  }
}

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
  const loader = new Loader().detectSupport(probe);
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return loader;
}

let shared: Promise<KTX2Loader> | undefined;

/** For models with such textures inside. */
export const ktx2Loader = (): Promise<KTX2Loader> => (shared ??= makeLoader());

const textures = new Map<string, Promise<THREE.Texture>>();

/** Load assets/processed/<name>.ktx2 as a tiling texture, once for all who ask. Whether it holds colour or data is stored in the file. */
export function loadTexture(name: string): Promise<THREE.Texture> {
  let texture = textures.get(name);
  if (!texture) textures.set(name, texture = fetchTexture(name));
  return texture;
}

async function fetchTexture(name: string): Promise<THREE.Texture> {
  const url = urls[`/assets/processed/${name}.ktx2`];
  if (!url) throw new Error(`No processed texture called ${name}`);
  const loader = await ktx2Loader(), map = await inTurn(url, () => loader.loadAsync(url));
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

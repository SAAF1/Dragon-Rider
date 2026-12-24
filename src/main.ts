import * as THREE from 'three/webgpu';
import './ui/style.css';
import { DPR_CAP, loadSettings, saveSettings, SHADOW_SIZE, type Settings } from './core/settings';
import { viewById, type View } from './core/shots';
import { Dragon } from './dragon/dragon';
import { Atmosphere } from './rendering/atmosphere';
import { bootScreen, titleScreen } from './ui/screens';
import { buildWorld, type WorldPart } from './world';
import { ZONES } from './world/zones';

/** What the capture harness reads: set after a ?shot= frame is drawn, or with ready false if startup failed. */
export interface Probe {
  ready: boolean;
  backend: string;
  drawCalls: number;
  triangles: number;
  textureMemoryMB: number;
  finite: boolean;
}
declare global {
  interface Window { __DRAGONSKY__?: Probe }
}

const params = new URLSearchParams(location.search);
const ui = document.getElementById('ui')!;

async function main(): Promise<void> {
  bootScreen(ui, 'ui.boot.loading');
  const settings = loadSettings();
  const shotId = params.get('shot');
  const shot = shotId ? viewById(shotId) : undefined;
  if (shotId && !shot) throw new Error(`Unknown or unavailable shot: ${shotId}`);

  const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: params.get('renderer') === 'webgl' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  await renderer.init();
  document.getElementById('view')!.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 1, 20000);
  const atmosphere = new Atmosphere(renderer, scene);
  const [world, vael] = await Promise.all([buildWorld(), Dragon.load('vael')]);
  scene.add(world.object, vael.object);
  const parts: WorldPart[] = [world, vael];

  const applySettings = (s: Settings) => {
    renderer.setPixelRatio(shot ? 1 : Math.min(devicePixelRatio, DPR_CAP[s.quality]));
    atmosphere.setShadowSize(SHADOW_SIZE[s.quality]);
  };
  const resize = () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  };
  let view: View;
  const target = new THREE.Vector3();
  const show = (next: View) => {
    view = next;
    camera.fov = view.camera.fov;
    camera.position.set(...view.camera.position);
    camera.lookAt(target.set(...view.camera.target));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    atmosphere.apply(view.look, camera);
    vael.place(camera, view.dragon, !shot);
  };
  applySettings(settings);
  resize();
  addEventListener('resize', resize);

  if (shot) {
    show(shot);
    ui.replaceChildren();
    await captureFrame(renderer, scene, camera, atmosphere, parts, shot.time, vael.object.position);
    return;
  }

  show(viewById(ZONES.arches.view)!);
  await renderer.compileAsync(scene, camera);
  titleScreen(ui, settings, 'arches', {
    zone: (id) => show(viewById(ZONES[id].view)!),
    settings: (s) => {
      saveSettings(s);
      applySettings(s);
    },
  });

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const offset = new THREE.Vector3();
  renderer.setAnimationLoop((ms: number) => {
    const time = still.matches ? 0 : ms / 1000;
    // A slow drift around the view, so the title feels alive without being a flight model.
    offset.set(Math.sin(time * 0.05) * 45, Math.sin(time * 0.037) * 14, 0);
    camera.position.set(...view.camera.position).add(offset);
    camera.lookAt(target);
    atmosphere.update(camera, time, vael.object.position);
    for (const part of parts) part.update?.(camera, time);
    renderer.render(scene, camera);
  });
}

/** Render one repeatable frame at a fixed time and publish its telemetry. */
async function captureFrame(
  renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, atmosphere: Atmosphere, parts: WorldPart[], time: number,
  hero: THREE.Vector3,
): Promise<void> {
  atmosphere.update(camera, time, hero);
  for (const part of parts) part.update?.(camera, time);
  await renderer.compileAsync(scene, camera);
  // The first frame uploads buffers and shadow maps; the second is the one measured.
  let stats = { drawCalls: 0, triangles: 0 };
  for (let i = 0; i < 2; i++) {
    renderer.info.reset();
    renderer.render(scene, camera);
    stats = { drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles };
    await new Promise(requestAnimationFrame);
  }
  let finite = true;
  scene.traverse((node) => {
    const position = (node as THREE.Mesh).geometry?.attributes?.position;
    if (!node.matrixWorld.elements.every(Number.isFinite) || (position && !(position.array as Float32Array).every(Number.isFinite))) {
      finite = false;
    }
  });
  window.__DRAGONSKY__ = {
    ready: true,
    backend: 'isWebGPUBackend' in renderer.backend ? 'webgpu' : 'webgl2',
    ...stats,
    textureMemoryMB: renderer.info.memory.texturesSize / 1048576,
    finite,
  };
}

main().catch((error: unknown) => {
  console.error(error);
  bootScreen(ui, 'ui.boot.unsupported');
  window.__DRAGONSKY__ = { ready: false, backend: '', drawCalls: 0, triangles: 0, textureMemoryMB: 0, finite: false };
});

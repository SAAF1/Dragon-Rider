import * as THREE from 'three/webgpu';
import './ui/style.css';
import { DPR_CAP, loadSettings, saveSettings, SHADOW_SIZE, type Settings } from './core/settings';
import { viewById, type View } from './core/shots';
import { Dragon } from './dragon/dragon';
import { Atmosphere } from './rendering/atmosphere';
import { swellHeight } from './rendering/sea';
import { Controls } from './play/controls';
import { FlightSession, gatherSolids } from './play/session';
import type { Collider } from './physics/collider';
import { FIRST_SCENE, SCENES, StorySession } from './story/session';
import { loadProgress } from './story/save';
import { makeLamps, Stage, type Lamps } from './story/stage';
import { controlList, flightHud, footControlList, pauseDialog } from './ui/flightScreens';
import { bootScreen, titleScreen } from './ui/screens';
import { buildWorld, type WorldPart } from './world';
import { ZONES, type ZoneId } from './world/zones';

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
  interface Window { __DRAGONSKY__?: Probe; __FLIGHT__?: () => object | undefined; __STORY__?: () => object | undefined; __PACE__?: { steps: number; turns: number } }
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
  renderer.shadowMap.type = THREE.PCFShadowMap;
  await renderer.init();
  document.getElementById('view')!.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 1, 20000);
  const atmosphere = new Atmosphere(renderer, scene);
  const [world, vael] = await Promise.all([buildWorld(), Dragon.load('vael')]);
  const lamps = makeLamps();
  scene.add(world.object, vael.object, lamps.glow, lamps.fire);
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
  const target = new THREE.Vector3();
  const show = (view: View) => {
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

  await play({ renderer, scene, camera, atmosphere, parts, vael, world: world.object, settings, applySettings, show, lamps });
}

interface Shell {
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  atmosphere: Atmosphere;
  parts: WorldPart[];
  vael: Dragon;
  world: THREE.Object3D;
  settings: Settings;
  applySettings: (s: Settings) => void;
  show: (view: View) => void;
  lamps: Lamps;
}

/** The title screen, and the flights and the story that start from it. */
async function play({ renderer, scene, camera, atmosphere, parts, vael, world, settings, applySettings, show, lamps }: Shell): Promise<void> {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = renderer.domElement;
  let zone: ZoneId = 'arches';
  let view = viewById(ZONES[zone].view)!;
  /** What the player is in the middle of. */
  interface Game { kind: 'flight' | 'story'; controls: Controls; pause?: HTMLDialogElement; step(dt: number): void; end?(): void }
  let game: Game | undefined;
  let flight: FlightSession | undefined;
  let story: StorySession | undefined;
  let stage: Stage | undefined;
  let rocks: Collider | undefined;

  const look = (id: ZoneId) => {
    zone = id;
    view = viewById(ZONES[id].view)!;
    show(view);
  };
  const title = () => {
    game?.controls.dispose();
    game?.end?.();
    game = flight = story = undefined;
    look(zone);
    const saved = loadProgress();
    titleScreen(ui, settings, zone, saved === undefined ? 'new' : saved === null ? 'broken' : saved.scene in SCENES ? 'going' : 'ahead', {
      zone: look,
      settings: (s) => {
        saveSettings(s);
        applySettings(s);
      },
      fly: take,
      begin: () => void tell(FIRST_SCENE),
      resume: () => void tell(loadProgress()?.scene ?? FIRST_SCENE),
    });
  };
  /** Keys that can be paused. list shows what they do, and retry goes back to a checkpoint. */
  const listen = (list: () => HTMLElement, retry?: () => void): Controls => {
    const controls: Controls = new Controls(canvas, () => {
      if (!game) return;
      if (game.pause) return game.pause.close(); // the gamepad's start button, or a key that got through
      const resume = () => {
        game!.pause = undefined;
        controls.setActive(true);
        stage?.sounds.setActive(!!story);
      };
      controls.setActive(false);
      stage?.sounds.setActive(false);
      game.pause = pauseDialog(ui, list(), { resume, title, ...(retry && { retry: () => { resume(); retry(); } }) });
    });
    return controls;
  };
  const take = () => {
    rocks ??= gatherSolids(world);
    const session = flight = new FlightSession(camera, vael, rocks, still.matches);
    const controls = listen(() => controlList(settings.invertPitch));
    const hud = flightHud(ui, settings.invertPitch);
    game = {
      kind: 'flight', controls,
      step: (dt) => {
        const wishes = controls.read(dt, settings.invertPitch);
        // Reading the gamepad can pause or leave the flight
        if (!game || game.pause) return;
        clock += Math.min(dt, 0.1);
        session.update(wishes, clock, dt);
        hud.show(session.state, session.notice);
      },
    };
    controls.setActive(true);
  };
  /** Play the story from a scene. The first time, its cast and sets have to be loaded. */
  const tell = async (first: string) => {
    if (loading) return;
    loading = true;
    bootScreen(ui, 'ui.boot.loading');
    vael.place(undefined, undefined, false);
    try {
      if (!stage) {
        stage = await Stage.load({ renderer, scene, camera, atmosphere, vael, world, lamps }, still.matches);
        stage.setActive(true);
        await renderer.compileAsync(scene, camera);
      }
    } finally {
      loading = false;
    }
    const session = story = new StorySession(stage, camera, ui, first, title);
    const controls = listen(() => (stage!.hero.mode === 'glide' ? controlList(settings.invertPitch) : footControlList()), () => session.retry());
    game = {
      kind: 'story', controls,
      step: (dt) => {
        const passed = Math.min(dt, 0.1);
        clock += passed;
        session.update(controls, settings.invertPitch, clock, passed);
      },
      end: () => session.dispose(),
    };
    controls.setActive(true);
  };
  let loading = false;

  look(zone);
  await renderer.compileAsync(scene, camera);
  title();

  if (params.has('probe')) {
    // For tests/flight.play.mjs: where the dragon and camera are, and whether they are clear of rock and sea.
    window.__FLIGHT__ = () => flight && {
      ...structuredClone(flight.state), paused: !!game?.pause, notice: { ...flight.notice }, log: { ...flight.log }, clock,
      camera: { ...camera.position, fov: camera.fov, clear: flight.clearance(camera.position), sea: camera.position.y - swellHeight(camera.position.x, camera.position.z, clock) },
      clear: flight.clearance(flight.state.position), triangles: renderer.info.render.triangles, drawCalls: renderer.info.render.drawCalls,
    };
    // For tests/story.play.mjs
    window.__STORY__ = () => story && stage && {
      ...story.report(), paused: !!game?.pause, clock, triangles: renderer.info.render.triangles, drawCalls: renderer.info.render.drawCalls,
    };
  }

  const target = new THREE.Vector3();
  const offset = new THREE.Vector3();
  let last = 0;
  /** The world's clock. It stops while paused, and on the title screen for players who asked for less motion. */
  let clock = 0;
  /** Move the game on, without drawing. */
  const advance = (dt: number) => {
    if (game?.pause) game.controls.poll();
    else if (game) game.step(dt);
    else if (!loading) {
      if (!still.matches) clock += dt;
      // A slow drift around the view, so the title feels alive.
      offset.set(Math.sin(clock * 0.05) * 45, Math.sin(clock * 0.037) * 14, 0);
      camera.position.set(...view.camera.position).add(offset);
      camera.lookAt(target.set(...view.camera.target));
    }
  };
  // Drawing takes most of a second without a GPU, so tests may ask for several steps of 1/20 s per picture: ?probe=6
  const stepsPerPicture = Number(params.get('probe'));
  // Story tests set these while they run: steps of 1/20 s per turn of the loop, and how many turns share one picture
  const pace = window.__PACE__ = { steps: stepsPerPicture, turns: 1 };
  let turn = 0;
  renderer.setAnimationLoop((ms: number) => {
    const dt = Math.min(Math.max(ms / 1000 - last, 0), 0.25);
    last = ms / 1000;
    if (stepsPerPicture > 0) for (let i = 0; i < pace.steps; i++) advance(1 / 20);
    else advance(dt);
    if (loading || turn++ % pace.turns) return;
    if (story) stage!.draw();
    atmosphere.update(camera, clock, story ? stage!.hero.position : vael.object.position);
    for (const part of parts) part.update?.(camera, clock);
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

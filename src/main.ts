import * as THREE from 'three/webgpu';
import './ui/style.css';
import { audio } from './audio';
import { fallCourses } from './world/terrainWater';
import { findFalls, VILLAGE } from './audio/places';
import { Pace } from './core/pace';
import { FINE_REACH, loadSettings, PACE, SMALL_THINGS, pixelsPerPoint, saveSettings, SHADOW_SIZE, TRIANGLES, type Settings } from './core/settings';
import { sunAside, viewById, type View } from './core/shots';
import { bySlices, RUSH } from './core/slices';
import { strayView } from './core/stray';
import { hunt, Skirmish } from './combat/skirmish';
import { setGrass } from './world/terrainGrass';
import { FINE } from './world/assets';
import { FILM, THRIFT } from './world/thrift';
import { Dragon } from './dragon/dragon';
import { Blaze, EFFECTS, SmokeColumns, Torchlight } from './effects';
import { Flames } from './combat/flames';
import { RisingAir, Shaft } from './effects/air';
import { dustRing } from './effects/wash';
import { CLEFT, FIRES_AFAR, GROTTO, PALL, UPDRAFTS } from './story/places';
import { MOODS, type Mood } from './light/moods';
import { Weather } from './light/weather';
import { Atmosphere } from './rendering/atmosphere';
import { overfull } from './rendering/vertexBuffers';
import { CloudField } from './rendering/clouds';
import { Picture } from './rendering/picture';
import { swellHeight } from './rendering/sea';
import { idlePilot } from './physics/flightModel';
import { bindKeys, Controls, holdMouse, setSensitivity } from './play/controls';
import { FlightEffects } from './play/flightEffects';
import { Rider } from './characters/rider';
import { Leap } from './play/leap';
import { FlightSession, gatherSolids, solidsOf, solidTriangles } from './play/session';
import { neededFor, OPEN_SKY, Supply, type Goods } from './play/supply';
import { Collider } from './physics/collider';
import { ACTS, FIRST_SCENE, SCENES, StorySession } from './story/session';
import { CALM_CROWN } from './story/actFour';
import { loadProgress, Winnings } from './story/save';
import { Stage } from './story/stage';
import { FightHud } from './ui/fightHud';
import { flightHud } from './ui/flightScreens';
import { startMenus } from './ui/menus';
import { Roost } from './ui/roost';
import { Passing } from './ui/passing';
import { openRoost } from './ui/roostScreen';
import { hasRoost, roostOf } from './ui/roostState';
import { bootScreen, pauseDialog, titleScreen } from './ui/screens';
import { MouseSign } from './ui/mouseSign';
import { Veil } from './ui/veil';
import { buildWorld, type LaterPart, type World, type WorldPart } from './world';
import { HEED } from './world/folk';
import { CLOSE, setCloseRock } from './world/closeRock';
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
  interface Window { __DRAGONSKY__?: Probe; __FLIGHT__?: () => object | undefined; __STEP__?: (dt: number) => Promise<void>; __OVERFULL__?: () => string[]; __AUDIO__?: () => object; __STORY__?: () => object | undefined; __GAME__?: () => object; __ADVANCE__?: (steps: number, dt?: number) => object | undefined; __JUMP__?: (step: number) => void; __TELL__?: (scene: string) => Promise<void>; __LOOK__?: (view: { eye: number[]; mood?: Partial<Mood>; aside?: number; time: number; settle: number; dt?: number; act?: 'raid' | 'dragon'; after?: number }) => Promise<Probe>; __COST__?: () => object[]; __ROOST__?: Roost; __PACE__?: { steps: number; turns: number; look?: number[]; face?: string }; __EFFECTS__?: object }
}

const params = new URLSearchParams(location.search);
const ui = document.getElementById('ui')!;
/** Pixels per point of the screen that the player's choice allows, and what the computer can keep up with. */
let finest = 1;
const speed = new Pace();

async function main(): Promise<void> {
  const settings = loadSettings();
  const shotId = params.get('shot');
  let shot = shotId ? viewById(shotId) : undefined;
  const stray = params.get('stray');
  // ?eye=x,y,z,x,y,z looks from one place at another. ?vael=ahead,right,up,heading,pitch,bank,beat puts the dragon there
  // ?dragon=ignis_maw puts another dragon in Vael's place, to look at it in the real world
  const stand = params.get('dragon') ?? 'vael';
  const eye = params.get('eye')?.split(',').map(Number);
  const [ahead = -90, right = 0, up = 0, heading = 0, pitch = 0, bank = 0, beat = 0.1] = params.get('vael')?.split(',').map(Number) ?? [];
  const veil = shotId || stray || eye ? undefined : new Veil(document.body, 'ui.boot.loading');
  // Everything is fetched at once, and the line on the mist says how far it has come
  THREE.DefaultLoadingManager.onProgress = (_, done, all) => veil?.progress(done / all);
  if (shotId && !shot && !stray && !eye) throw new Error(`Unknown or unavailable shot: ${shotId}`);

  const renderer = new THREE.WebGPURenderer({ antialias: false, powerPreference: 'high-performance', forceWebGL: params.get('renderer') === 'webgl' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  await renderer.init();
  document.getElementById('view')!.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 1, 20000);
  // For pictures of places everything is there from the start. A player sees the title as soon as what stands behind it is there; play() fetches the rest
  const whole = !!(shotId || stray || eye);
  const [world, [vael, rider], clouds, small] = await Promise.all([buildWorld(whole), Dragon.load(stand).then(async (dragon) => [dragon, whole && stand === 'vael' ? await Rider.load(dragon) : undefined] as const), CloudField.load(), EFFECTS.load()]);
  const passing = whole ? undefined : await Passing.load();
  const atmosphere = new Atmosphere(scene, clouds);
  EFFECTS.falls = fallCourses;
  EFFECTS.cloudAt = (p) => clouds.thicknessAt(p);
  const picture = new Picture(renderer, atmosphere, clouds);
  scene.add(world.object, vael.object, small);
  atmosphere.light.measure(solidTriangles(world.object), [-3300, -60, -3900], [3300, 2580, 3300]);
  const parts: WorldPart[] = [EFFECTS, world, vael];
  if (rider) parts.push(rider);
  if (passing) scene.add(passing.object);

  const applySettings = (s: Settings) => {
    setSensitivity(s.sensitivity);
    document.documentElement.style.setProperty('--text', String(s.textSize));
    speed.reset();
    speed.aim = PACE[s.quality];
    THRIFT.most = TRIANGLES[s.quality];
    FINE.reach = FINE_REACH[s.quality];
    finest = pixelsPerPoint(s.quality, devicePixelRatio, innerWidth * innerHeight);
    renderer.setPixelRatio(shot ? 1 : finest);
    atmosphere.setShadowSize(SHADOW_SIZE[s.quality]);
    picture.setQuality(s.quality);
    setGrass(s.quality);
    setCloseRock(s.quality);
    EFFECTS.scale(SMALL_THINGS[s.quality]);
  };
  const resize = () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  };
  // ?mood=height=3,storm=0.8 looks at a view in other light; aside turns the sun, in degrees from the middle of the view
  const asked: Partial<Mood> & { aside?: number } = Object.fromEntries((params.get('mood') ?? '').split(',').filter(Boolean).map((part) => [part.split('=')[0], Number(part.split('=')[1])]));
  const target = new THREE.Vector3();
  const show = (view: View) => {
    camera.fov = view.camera.fov;
    camera.position.set(...view.camera.position);
    camera.lookAt(target.set(...view.camera.target));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    atmosphere.apply(view.look, camera, asked.aside ?? sunAside(view), asked);
    picture.restart();
    vael.place(camera, view.dragon, !shot);
  };
  applySettings(settings);
  resize();
  addEventListener('resize', resize);

  if (stray) {
    // A random place, hour and weather, as a flight would meet it
    shot = strayView(Number(stray), gatherSolids(world.object));
    show(shot);
    const [x, y, z] = shot.camera.position, weather = new Weather(regionsOf(), MOODS.arches_golden, Number(stray) * 2.4);
    for (let t = shot.time - 30; t < shot.time; t++) weather.update(x, y, z, t);
    atmosphere.follow(weather.now, weather.heading);
    atmosphere.light.become(weather.now, true);
  }
  if (eye) {
    shot = {
      id: 'eye', zone: 'arches', look: 'arches_golden', time: 60, dragon: { ahead, right, up, heading, pitch, bank, beat, effort: 0.7 },
      camera: { position: [eye[0]!, eye[1]!, eye[2]!], target: [eye[3]!, eye[4]!, eye[5]!], fov: 60 },
    };
  }
  picture.hero = { object: vael.object, reach: 9 * vael.bulk, height: 0 };
  // ?tear=x,z,radius,open;...: rents in the maelstrom, for looking at it in every state
  params.get('tear')?.split(';').forEach((tear, i) => clouds.tears[i]!.value.fromArray(tear.split(',').map(Number)));
  if (params.has('probe')) window.__COST__ = () => costOf(scene, camera);
  if (shot) {
    if (!stray) show(shot);
    ui.replaceChildren();
    // ?duel=vael,2,1,9: a fight at the second moment that Vael breathes fire, or a rival does, seen from the side
    const [whose, times = 1, side = 1, near = 0] = params.get('duel')?.split(',') ?? [];
    if (whose) {
      const rocks = gatherSolids(world.object), effects = new FlightEffects();
      const session = new FlightSession(camera, vael, rider, rocks, effects, true), skirmish = await Skirmish.load(vael, 3), wishes = idlePilot();
      scene.add(effects.object, skirmish.object);
      parts.push(skirmish);
      skirmish.enter(session, rocks);
      const { x, y, z } = session.state.position, { heading } = session.state;
      skirmish.raise({ x: x + Math.sin(heading) * 260, y: y + 20, z: z + Math.cos(heading) * 260 }, 3);
      let clock = shot.time, blown = 0, seen = 0;
      const { fight } = skirmish;
      const blowing = () => (whose === 'vael' ? fight!.vael.blowing : fight!.rivals.some((f) => f.blowing));
      for (let t = 0; t < 120 && seen < Number(times); t += 1 / 30, clock += 1 / 30) {
        const was = blown;
        blown = blowing() ? blown + 1 / 30 : 0;
        if (was < 0.6 && blown >= 0.6) seen++;
        Object.assign(wishes, idlePilot());
        const close = hunt(skirmish.fight!, t, wishes), fire = whose === 'vael' && close;
        EFFECTS.tick(clock);
        skirmish.guide(wishes, 1 / 30);
        session.update(wishes, clock, 1 / 30);
        skirmish.play(fire, clock, 1 / 30);
      }
      const p = vael.object.position, rival = (whose === 'vael' ? fight!.target : fight!.rivals.find((f) => f.blowing))?.state.position ?? p;
      const [dx, dz] = [rival.x - p.x, rival.z - p.z], far = Math.max(Math.hypot(dx, dz), 1), back = (0.62 * far + 11) * Number(side);
      camera.position.set((p.x + rival.x) / 2 - (dz / far) * back, (p.y + rival.y) / 2 + 3, (p.z + rival.z) / 2 + (dx / far) * back);
      camera.lookAt(target.set((p.x + rival.x) / 2, (p.y + rival.y) / 2 + 1.5, (p.z + rival.z) / 2));
      if (Number(near)) {
        // A fourth number: so many metres from the middle of whoever breathes fire
        const who = whose === 'vael' ? { ...p } : { ...rival }, on = whose === 'vael' ? 1 : -1;
        camera.position.set(who.x + (dx / far) * on * Number(near) * 0.55 - (dz / far) * Number(near) * Number(side), who.y + 1.5, who.z + (dz / far) * on * Number(near) * 0.55 + (dx / far) * Number(near) * Number(side));
        camera.lookAt(target.set(who.x + (dx / far) * on * 5, who.y + 0.5, who.z + (dz / far) * on * 5));
      }
      camera.fov = 58;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      picture.restart();
      shot = { ...shot, time: clock - 1 / 30 };
    }
    const stand = { renderer, scene, camera, atmosphere, parts, picture };
    // Sharp shadows are drawn round Vael, or round whatever a free view looks at
    const seen = () => camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(5).add(camera.position);
    await captureFrame(stand, shot.time, eye && !params.has('vael') ? seen() : vael.object.position, Number(params.get('settle') ?? 10));
    // For pipeline/capture/look.mjs: more pictures without loading the world again. With dt, time goes on from the picture before
    if (eye) window.__LOOK__ = async ({ eye: [a, b, c, d, e, f], mood, aside, time, settle, dt, act, after = 0 }) => {
      const eyes: View = { ...shot!, time, camera: { position: [a!, b!, c!], target: [d!, e!, f!], fov: 60 } };
      if (!dt) {
        Object.assign(asked, mood, { aside });
        show(eyes);
        camera.near = 0.25;
        camera.updateProjectionMatrix();
      }
      // What people and gulls do in a raid, or as a dragon passes over the middle of the view, so many seconds on
      if (after) {
        HEED.raid = act === 'raid';
        HEED.dragon = act ? new THREE.Vector3(d!, e! + 16, f!) : undefined;
        for (let t = 0; t < after; t += 0.1) for (const part of parts) part.update?.(camera, time - after + t);
      }
      await captureFrame(stand, time, seen(), settle);
      return window.__DRAGONSKY__!;
    };
    // For pipeline/capture/effects.mjs, which lights fires of its own
    if (eye) window.__EFFECTS__ = { EFFECTS, Torchlight, Blaze, SmokeColumns, RisingAir, Shaft, dustRing, GROTTO, CLEFT, FIRES_AFAR, PALL, UPDRAFTS, fallCourses, Flames };
    return;
  }

  audio.world(findFalls(world.object), VILLAGE);
  audio.start(settings.volumes);
  bindKeys(settings.keys);
  startMenus();
  await play({ veil: veil!, renderer, scene, camera, atmosphere, parts, picture, clouds, vael, world, passing: passing!, settings, applySettings, show });
}

/** What a picture is made of: triangles times copies of every mesh that shows, dearest first. */
function costOf(scene: THREE.Scene, camera: THREE.PerspectiveCamera): { name: string; layers: number; triangles: number }[] {
  const cost: { name: string; layers: number; triangles: number }[] = [], view = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
  scene.traverseVisible((node) => {
    const { geometry, count = 1, material } = node as THREE.InstancedMesh;
    // Only what the camera sees, and whatever casts shadows
    if (!geometry || (node.frustumCulled && node.layers.isEnabled(0) && !view.intersectsObject(node))) return;
    const copies = (geometry as THREE.InstancedBufferGeometry).isInstancedBufferGeometry ? (geometry as THREE.InstancedBufferGeometry).instanceCount : count;
    const above: string[] = [];
    for (let n: THREE.Object3D | null = node; n; n = n.parent) above.push(n.name || n.constructor.name);
    cost.push({ name: `${above.slice(0, 3).join('<')} ${(material as THREE.Material).name}`, layers: node.layers.mask, triangles: ((geometry.index?.count ?? geometry.attributes.position?.count ?? 0) / 3) * copies });
  });
  return cost.sort((a, b) => b.triangles - a.triangles);
}

interface View3D {
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  atmosphere: Atmosphere;
  parts: WorldPart[];
  picture: Picture;
}

interface Shell extends View3D {
  clouds: CloudField;
  veil: Veil;
  vael: Dragon;
  passing: Passing;
  world: World;
  settings: Settings;
  applySettings: (s: Settings) => void;
  show: (view: View) => void;
}

/** Each part of the world with the weather of its plate. */
const regionsOf = () => Object.values(ZONES).map(({ centre, altitude, view }) => {
  const mood = MOODS[viewById(view)!.look];
  // Whoever has flown to the end of the story finds the crown at peace
  return { centre, altitude, mood: mood.tempest && atPeace() ? CALM_CROWN : mood };
});
const atPeace = () => loadProgress()?.scene === 'a4_open_sky';

/** The title screen, and the flights and the story that start from it. */
async function play({ veil, renderer, scene, camera, atmosphere, parts, picture, clouds, vael, world, passing, settings, applySettings, show }: Shell): Promise<void> {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  /** Less motion: as the player chose, or else as the computer is set. */
  const calm = () => settings.calm ?? still.matches;
  const quieten = () => { atmosphere.calm = EFFECTS.calm = calm(); document.documentElement.classList.toggle('calm', calm()); };
  quieten();
  const change = (s: Settings) => {
    saveSettings(s);
    applySettings(s);
    audio.setVolumes(s.volumes);
    quieten();
  };
  const canvas = renderer.domElement;
  const mouseSign = new MouseSign(document.body);
  /** The reach that the player looks at from the title, or none: then it is Vael on the roost ledge. */
  let zone: ZoneId | undefined;
  let view = viewById(ZONES.arches.view)!;
  /** What the player is in the middle of. */
  interface Game { controls: Controls; pause?: HTMLDialogElement; step(dt: number): void; end?(): void }
  let game: Game | undefined;
  let flight: FlightSession | undefined;
  let story: StorySession | undefined;
  let stage: Stage | undefined;
  let loading = false;
  /** The title fades, and the story is about to load. */
  let leaving = false;
  /** Everything that one can run into. It grows as parts of the world arrive. */
  const rocks = new Collider([]);
  /** Kael in the saddle and the gear, once they have come. */
  let rider: Rider | undefined;
  const effects = new FlightEffects();
  scene.add(effects.object);
  let weather: Weather | undefined;
  /** Wild dragons for free flight. They are fetched while the first flight has already begun. */
  let skirmish: Skirmish | undefined;
  let fetched: Promise<Skirmish> | undefined;
  const wild = () => fetched ??= (async () => {
    const made = await Skirmish.load(vael, 3);
    await picture.prepare(made.object, scene, camera);
    scene.add(made.object);
    parts.push(made);
    return skirmish = made;
  })();

  /** The storm at a place, as far as Vael can drink it. */
  const sky = (p: { x: number; y: number; z: number }) => ({ cloud: clouds.thicknessAt(p), fierce: THREE.MathUtils.smoothstep(atmosphere.mood.storm, 0.4, 0.85) });
  const roost = new Roost({ dragon: vael, get rider() { return rider; }, camera, atmosphere, picture, passing });
  const ready = (object: THREE.Object3D) => picture.prepare(object, scene, camera);
  const bring = async (part: LaterPart) => bySlices(rocks.add(solidsOf(await world.bring(part, ready))));
  const supply: Supply<Goods> = new Supply<Goods>([
    { name: 'rock', megabytes: 17, fetch: async () => { await world.rest(); await bySlices(rocks.add(solidsOf(world.object))); } },
    { name: 'village', megabytes: 60, fetch: () => bring('village') },
    { name: 'cast', megabytes: 28, fetch: async () => {
      const parts = { scene, camera, atmosphere, picture, vael, world: world.object, solids: rocks, crown: world.crown, clouds, effects, get rider() { return rider; }, regions: regionsOf(), renderer, wild, arrived };
      stage = await Stage.load(parts, calm());
      await ready(stage.root);
    } },
    { name: 'egg', megabytes: 5, fetch: () => stage!.fetch('egg') },
    { name: 'lynx', megabytes: 3, fetch: () => stage!.fetch('lynx') },
    { name: 'hatchling', megabytes: 15, fetch: () => stage!.fetch('hatchling') },
    { name: 'halvard', megabytes: 9, fetch: () => stage!.fetch('halvard') },
    { name: 'rider', megabytes: 17, fetch: async () => {
      const made = await Rider.load(vael);
      if (!made) return;
      made.wear({ saddle: false, fin: false, winch: false });
      await ready(vael.object);
      rider = made;
      parts.push(made);
      if (roost.active) roost.wear(roost.worn);
    } },
    { name: 'wildlife', megabytes: 5, fetch: () => bring('wildlife') },
    { name: 'court', megabytes: 8, fetch: () => bring('court') },
  ]);
  /** What the player is waiting for, and how many files had come when the present load began. */
  let awaited: readonly Goods[] | undefined, files = { done: 0, all: 0 };
  const from = { done: 0, all: 0 };
  /** How many wait at this moment. */
  let waits = 0;
  supply.begins = () => { Object.assign(from, files); };
  THREE.DefaultLoadingManager.onProgress = (_, done, all) => {
    files = { done, all };
    if (awaited) veil.progress(supply.share(awaited, all > from.all ? (done - from.done) / (all - from.done) : 0));
  };
  /** Wait for things that the player cannot go on without, with the line on the veil. */
  const need = async (goods: readonly Goods[]): Promise<void> => {
    if (supply.has(goods)) return;
    awaited = goods;
    veil.again();
    veil.progress(supply.share(goods));
    // Behind the closed veil nothing moves and nothing is drawn, so that all the time goes into what is awaited
    waits++;
    RUSH.on = true;
    try { await supply.need(goods); } finally {
      if (!--waits) {
        RUSH.on = false;
        awaited = undefined;
      }
    }
  };
  /** Between two scenes the curtain is down already. If the next one is not here yet, the veil comes over it with its line. */
  let held = false;
  function arrived(id: string): boolean {
    const goods = neededFor(id);
    if (supply.has(goods)) return true;
    if (!held) {
      held = true;
      void veil.close('ui.boot.loading').then(() => need(goods)).catch(giveUp).finally(() => { held = false; veil.open(); });
    }
    return false;
  }
  /** Something could not be fetched. Back to the title, from where one may try again. */
  function giveUp(error: unknown): void {
    console.error(error);
    title();
  }
  if (params.has('probe')) window.__ROOST__ = roost;
  const look = (id: ZoneId | undefined) => {
    zone = id;
    if (!id) return roost.enter();
    roost.leave();
    view = viewById(ZONES[id].view)!;
    show(view);
  };
  /** The title fades and takes no more orders. */
  const leave = () => {
    holdMouse(canvas);
    const screen = document.querySelector<HTMLElement>('main.title');
    screen?.classList.add('leaving');
    if (screen) screen.inert = true;
  };
  const title = () => {
    game?.controls.dispose();
    game?.end?.();
    flight?.leap?.end();
    game = flight = story = weather = undefined;
    skirmish?.leave();
    effects.clear();
    audio.pause(false);
    audio.flight(null);
    audio.mood('title');
    zone = undefined;
    vael.place(undefined, undefined, false);
    roost.enter();
    const saved = loadProgress(), scene = saved?.scene, next = scene === undefined ? undefined : SCENES[scene];
    titleScreen(ui, settings, zone, {
      state: saved === undefined ? 'new' : saved === null ? 'broken' : next ? 'going' : 'ahead',
      act: next && ACTS.findLast((act) => scene!.startsWith(act.id))?.title, place: next?.place,
      acts: ACTS.filter((act) => scene && act.id < scene.slice(0, 2)),
    }, {
      zone: look, settings: change,
      fly: () => {
        leave();
        if (zone && supply.has(OPEN_SKY)) return take();
        void veil.close('ui.boot.loading').then(() => need(OPEN_SKY)).then(() => { if (!game) take(zone ? undefined : roost.launch); }).catch(giveUp).finally(() => veil.open());
      },
      begin: (from) => void tell(from ?? FIRST_SCENE),
      resume: () => void tell(loadProgress()?.scene ?? FIRST_SCENE),
      ...(hasRoost(scene) && { roost: () => {
        // The gear on Vael is what this screen is about
        if (!supply.has(['rider'])) return void veil.close('ui.boot.loading').then(() => need(['rider'])).then(() => { if (!game && !leaving) gearUp(); }).catch(giveUp).finally(() => veil.open());
        gearUp();
      } }),
    });
    const gearUp = () => {
      let state = roostOf(saved!);
      const worn = () => Object.fromEntries(Object.entries(state.gear).map(([gear, { state: how }]) => [gear, how === 'fitted']));
      if (!roost.active) look(undefined);
      roost.look('roost');
      openRoost(ui, {
        state: () => state,
        fit: (gear) => {
          new Winnings(scene!).buy(gear);
          return state = roostOf(loadProgress() ?? undefined);
        },
        preview: (gear) => { roost.wear({ ...worn(), ...(gear && { [gear]: true }) }); roost.look(gear ?? 'roost'); },
      }, () => roost.look('title'));
    };
  };
  /** Keys that can be paused. In the story, the pause shows the mission and can go back to a checkpoint. */
  const listen = (session?: StorySession): Controls => {
    const controls: Controls = new Controls(canvas, () => {
      if (!game) return;
      if (game.pause) return game.pause.close(); // the gamepad's start button, or a key that got through
      const resume = () => {
        game!.pause = undefined;
        controls.setActive(true);
        audio.pause(false);
        session?.remind();
      };
      controls.setActive(false);
      audio.pause(true);
      game.pause = pauseDialog(ui, settings, {
        settings: change, resume, title: () => void veil.close().then(() => { title(); veil.open(); }), ...(session && { retry: () => { resume(); session.retry(); } }),
      }, session?.mission);
    });
    return controls;
  };
  /** Free flight, from in front of the camera or from a ledge. */
  const take = (from?: { at: THREE.Vector3; heading: number }) => {
    roost.leave();
    weather = new Weather(regionsOf(), atmosphere.mood, atmosphere.heading, clock);
    const session = flight = new FlightSession(camera, vael, rider, rocks, effects, calm(), from);
    const controls = listen();
    const hud = flightHud(ui), fightHud = new FightHud(ui);
    let quiet = 0, music = 'calm_flight';
    if (rider) void Leap.load(camera, rocks, rider, scene, still.matches).then((leap) => { if (flight === session) session.leap = leap; }, console.error);
    void wild().then((s) => { if (flight !== session) return; s.enter(session, rocks, sky).storm.awake = true; }, console.error);
    game = {
      controls,
      step: (dt) => {
        const wishes = controls.read(dt, settings.invertPitch);
        // Reading the gamepad can pause or leave the flight
        if (!game || game.pause) return;
        clock += Math.min(dt, 0.1);
        if (skirmish?.fight) {
          // The crown belongs to wild dragons. Some time after they have been driven off, others come
          quiet -= dt;
          if (!skirmish.left && quiet <= 0 && !atPeace()) {
            // Never out of thin air next to the player: on the far side of the crown if need be
            const [x, z] = ZONES.crown.centre, { position: p } = session.state, dx = x - p.x, dz = z - p.z, far = Math.max(Math.hypot(dx, dz), 1), further = Math.max(620 - far, 0);
            skirmish.raise({ x: x + (dx / far) * further, y: 2150, z: z + (dz / far) * further }, 3);
            quiet = 150;
          }
          skirmish.guide(wishes, dt);
        }
        if (controls.vaulted) session.vault();
        if (controls.whistled) session.whistle();
        if (controls.opened && session.leap?.away) session.leap.spread();
        session.update(wishes, clock, dt);
        if (skirmish?.fight) {
          if (controls.aimed) skirmish.fight.lock();
          skirmish.siphon = controls.siphon;
          skirmish.play(controls.fire, clock, dt);
          const next = skirmish.hunted ? 'fight' : 'calm_flight';
          if (next !== music) audio.mood(music = next);
          fightHud.show(skirmish, camera, dt);
        }
        hud.show(session.state, session.notice, dt, skirmish?.hunted);
      },
      end: () => { hud.dispose(); fightHud.dispose(); },
    };
    controls.setActive(true);
    audio.stage = 'grown';
    audio.mood('calm_flight');
  };
  /** Play the story from a scene. The first time, its cast and sets have to be loaded. */
  const tell = async (first: string) => {
    if (loading || leaving) return;
    leaving = true;
    // The mist rolls in over the ledge, the first time long enough to hide the loading, and rolls off again over the story
    leave();
    await veil.close('ui.boot.loading');
    loading = true;
    roost.leave();
    vael.place(undefined, undefined, false);
    try {
      await need(neededFor(first));
      if (!stage) throw new Error('No stage');
      await stage.prepare(first);
    } catch (error) {
      giveUp(error);
      veil.open();
      return;
    } finally {
      loading = leaving = false;
    }
    stage.time = clock;
    const session = story = new StorySession(stage, camera, ui, first, () => { veil.cut('ink'); title(); veil.open(); });
    const controls = listen(session);
    game = {
      controls,
      step: (dt) => {
        const passed = Math.min(dt, 0.1);
        clock += passed;
        clock += session.update(controls, settings.invertPitch, clock, passed);
      },
      end: () => session.dispose(),
    };
    controls.setActive(true);
    veil.open();
  };

  // The title comes last: from then on, everything below has to be there
  roost.enter();
  atmosphere.update(camera, 0, vael.object.position);
  for (const part of parts) part.update?.(camera, 0);
  await picture.compile(scene, camera);
  title();

  if (params.has('probe') || params.has('film')) {
    window.__EFFECTS__ = { EFFECTS, flight: () => flight, fallCourses }; // for the staged shots of pipeline/capture/film.mjs
    window.__AUDIO__ = () => audio.report(); // for tests/audio.play.mjs
    window.__TAP__ = () => audio.tap(); // for tests/record.mjs
    // For tests/flight.play.mjs: where the dragon and camera are, and whether they are clear of rock and sea.
    window.__FLIGHT__ = () => flight && {
      ...structuredClone(flight.state), paused: !!game?.pause, notice: { ...flight.notice }, log: { ...flight.log }, clock,
      camera: { ...camera.position, fov: camera.fov, clear: flight.clearance(camera.position), sea: camera.position.y - swellHeight(camera.position.x, camera.position.z, clock) },
      fight: skirmish?.fight && { vigour: skirmish.fight.vael.vigour, breath: skirmish.fight.vael.breath, down: skirmish.fight.down, charge: skirmish.fight.storm.charge, here: skirmish.fight.storm.here, tempest: skirmish.fight.vael.tempest, target: skirmish.fight.target?.state.position, rivals: skirmish.fight.rivals.map((r) => ({ plan: r.mind!.plan, vigour: r.vigour, ...r.state.position })) },
      clear: flight.clearance(flight.state.position), triangles: renderer.info.render.triangles, drawCalls: renderer.info.render.drawCalls,
    };
    // For pipeline/capture/direct.mjs, which sets things up by hand
    window.__GAME__ = () => ({ crown: world.crown, supply, skirmish, flight, stage, story, clouds, atmosphere, vael, camera });
    // For tests/story.play.mjs
    window.__OVERFULL__ = () => overfull(scene);
    window.__STORY__ = () => story && stage && { ...story.report(), paused: !!game?.pause, clock, ...counted };
  }

  const target = new THREE.Vector3();
  const offset = new THREE.Vector3();
  let last = 0;
  /** The world's clock. It stops while paused, and on the title screen for players who asked for less motion. */
  let clock = 0;
  /** Move the game on, without drawing. */
  const advance = (dt: number) => {
    mouseSign.show(!!game && !game.pause && game.controls.mouseless, dt);
    if (game?.pause) game.controls.poll();
    else if (game) {
      EFFECTS.tick(clock);
      game.step(dt);
    }
    else if (roost.active) {
      if (!calm()) clock += dt;
      roost.update(dt, clock, calm());
    } else if (!loading && !waits) {
      if (!calm()) clock += dt;
      // A slow drift around the view, so the title feels alive.
      offset.set(Math.sin(clock * 0.05) * 45, Math.sin(clock * 0.037) * 14, 0);
      camera.position.set(...view.camera.position).add(offset);
      camera.lookAt(target.set(...view.camera.target));
    }
  };
  // For tests/story.play.mjs: play on by steps of 1/20 s without drawing, and say how things stand
  if (params.has('probe')) window.__ADVANCE__ = (steps, dt = 1 / 20) => {
    for (let i = 0; i < steps; i++) advance(dt);
    if (stage?.stormy) stage.storm!.frame(camera); // a filmed moment is heard from where it is filmed
    camera.updateMatrixWorld();
    audio.listen(camera);
    return window.__STORY__?.();
  };
  if (params.has('probe')) window.__JUMP__ = (step) => story?.jump(step);
  // For tests/audio.play.mjs: from scene to scene without loading everything again
  if (params.has('probe')) window.__TELL__ = async (scene) => { title(); await tell(scene); };
  // Drawing takes most of a second without a GPU, so tests may ask for several steps of 1/20 s per picture: ?probe=6
  const stepsPerPicture = Number(params.get('probe'));
  // Story tests set these while they run: steps of 1/20 s per turn of the loop, and how many turns share one picture
  const pace: { steps: number; turns: number; look?: number[]; face?: string } = window.__PACE__ = { steps: stepsPerPicture, turns: 1 };
  let turn = 0;
  const counted = { triangles: 0, drawCalls: 0 };
  const draw = () => {
    if (loading || waits) return;
    if (story) stage!.draw();
    // look: where a test wants the camera, and where it looks, in metres right, up and ahead of whoever is played
    if (pace.look && (story || flight)) {
      const focus = story ? stage!.focus : vael.object.position, facing = story ? stage!.facing : flight!.state.heading, [a, b, c, d, e, f] = pace.look as [number, number, number, number, number, number], [sin, cos] = [Math.sin(facing), Math.cos(facing)];
      camera.position.set(focus.x - cos * a + sin * c, focus.y + b, focus.z + sin * a + cos * c);
      camera.lookAt(target.set(focus.x - cos * d + sin * f, focus.y + e, focus.z + sin * d + cos * f));
      camera.updateMatrixWorld();
    }
    if (!story && weather) {
      const { x, y, z } = vael.object.position;
      weather.update(x, y, z, clock);
      atmosphere.follow(weather.now, weather.heading);
    }
    // face: whose face a test wants to see large, from where the camera stands
    const shot = { fov: camera.fov, turn: camera.quaternion.clone() }, head = pace.face && (pace.face === 'kael' ? stage?.hero.figure.object : scene.getObjectByName(pace.face))?.getObjectByName('head');
    if (head) {
      head.updateWorldMatrix(true, false);
      camera.lookAt(head.getWorldPosition(target).setY(target.y + 0.07));
      camera.fov = (Math.atan(0.17 / camera.position.distanceTo(target)) * 360) / Math.PI;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    }
    // What the villagers and gulls take notice of
    HEED.dragon = flight || (story && stage!.flying && !stage!.hero.flight) ? vael.object.position : undefined;
    HEED.player = story && !HEED.dragon ? stage!.focus : undefined;
    HEED.raid = !!story && !!stage!.raid;
    HEED.talk = story ? stage!.performance.heard : undefined;
    FILM.talk = !!HEED.talk;
    CLOSE.attend(FILM.talk);
    atmosphere.update(camera, clock, story ? stage!.focus : vael.object.position);
    for (const part of parts) part.update?.(camera, clock);
    picture.hero = story && !stage!.flying ? { object: stage!.hero.figure.object, reach: 1.3, height: 0.9 } : { object: vael.object, reach: 9 * vael.bulk, height: 0 };
    picture.render(scene, camera, clock - drawn);
    THRIFT.spent(renderer.info.render.triangles, camera, Math.max(clock - drawn, 0));
    Object.assign(counted, { triangles: renderer.info.render.triangles, drawCalls: renderer.info.render.drawCalls });
    drawn = clock;
    if (head) {
      camera.fov = shot.fov;
      camera.quaternion.copy(shot.turn);
      camera.updateProjectionMatrix();
    }
  };
  let drawn = 0, shown = false;
  // For pipeline/capture/film.mjs, which draws one picture for each step of time that it asks for
  let step: { dt: number; done: () => void } | undefined;
  const filming = params.has('film');
  if (filming) window.__STEP__ = (dt) => new Promise<void>((done) => { step = { dt, done }; });
  // The key left of 1 shows pictures per second and pixels per point of the screen
  const meter = document.createElement('output');
  meter.className = 'pace';
  meter.hidden = true;
  ui.after(meter);
  addEventListener('keydown', (e) => { if (e.code === 'Backquote' && !e.repeat) meter.hidden = !meter.hidden; });
  renderer.setAnimationLoop((ms: number) => {
    const dt = Math.min(Math.max(ms / 1000 - last, 0), 0.25);
    if (!filming && stepsPerPicture <= 0 && !document.hidden && !loading && !waits) {
      if (speed.note(ms - last * 1000, ms, finest)) renderer.setPixelRatio(speed.ratio(finest));
      if (!meter.hidden && speed.typical) meter.value = `${Math.round(1000 / speed.typical)} \u00b7 ${renderer.getPixelRatio().toFixed(2)}`;
    }
    last = ms / 1000;
    if (filming) {
      if (!step) return;
      const { dt: asked, done } = step;
      step = undefined;
      advance(asked);
      draw();
      return done();
    }
    if (stepsPerPicture > 0) for (let i = 0; i < pace.steps; i++) advance(1 / 20);
    else advance(dt);
    if (stepsPerPicture > 0 && turn++ % pace.turns) return;
    draw();
    audio.listen(camera);
    if (shown) return;
    // The first picture builds what is left to build. After it the mist may go, and the rest of the game come
    shown = true;
    veil.open();
    supply.start();
  });
}

/** Render one repeatable frame at a fixed time and publish its telemetry. */
async function captureFrame({ renderer, scene, camera, atmosphere, parts, picture }: View3D, time: number, hero: THREE.Vector3, settle: number): Promise<void> {
  atmosphere.update(camera, time, hero);
  await atmosphere.light.settled();
  for (const part of parts) part.update?.(camera, time);
  atmosphere.update(camera, time, hero); // the village has only now lit its lamps
  await renderer.compileAsync(scene, camera);
  // The first frame uploads buffers and shadow maps; the second is the one measured.
  let stats = { drawCalls: 0, triangles: 0 };
  for (let i = settle ? 0 : 2; i < 2; i++) {
    // A few updates later, as in play, whatever turned out to be empty has gone
    if (i) for (let k = 0; k < 4; k++) for (const part of parts) part.update?.(camera, time);
    renderer.info.reset();
    picture.restart();
    picture.render(scene, camera, 0, i ? settle : 1);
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

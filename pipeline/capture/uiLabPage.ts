import * as THREE from 'three/webgpu';
import '../../src/ui/style.css';
import { DEFAULTS, type Settings } from '../../src/core/settings';
import type { Skirmish } from '../../src/combat/skirmish';
import { flightHud } from '../../src/ui/flightScreens';
import { FightHud } from '../../src/ui/fightHud';
import { used } from '../../src/ui/device';
import { startMenus } from '../../src/ui/menus';
import { openRoost } from '../../src/ui/roostScreen';
import { roostOf, type RoostState } from '../../src/ui/roostState';
import { openControls, openSettings, pauseDialog, titleScreen, type Tale } from '../../src/ui/screens';
import { StoryHud, type HudState, type Mark } from '../../src/ui/storyHud';
import { MouseSign } from '../../src/ui/mouseSign';
import { ShopCard } from '../../src/ui/shopCard';
import { TrialHud } from '../../src/ui/trialHud';
import type { Run } from '../../src/play/trials';
import type { Winnings } from '../../src/story/save';
import { Veil } from '../../src/ui/veil';
import { openCredits } from '../../src/ui/credits';
import { FOOT_KEYS, KEYS, STEER_KEYS } from '../../src/play/controls';
import type { FlightState } from '../../src/physics/flightModel';

/** The screens with made-up numbers in front of a still picture, so that they can be drawn in a moment. For uiLab.mjs. */
const ui = document.getElementById('ui')!, nothing = () => undefined;
const settings: Settings = structuredClone(DEFAULTS);
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.3, 5000);
camera.updateMatrixWorld();
const at = (x: number, y: number, far: number) => new THREE.Vector3(x, y, 0.5).unproject(camera).normalize().multiplyScalar(far);
const tale: Tale = { state: 'going', act: 'story.act_2_title', place: 'hud.altitude_arches', acts: [{ title: 'story.act_1_title', scene: 'a1_hum' }] };
const title = (how: Tale) => titleScreen(ui, settings, undefined, how, { zone: nothing, settings: nothing, fly: nothing, begin: nothing, resume: nothing, ...(how.state === 'going' && { roost: nothing }) });

const goal: Mark = { at: at(0.34, 0.16, 140), kind: 'goal' };
const calm: HudState = { marks: [], curtain: 0, quiet: false };
/** seconds: how long it has been going on. The mission is read first, and what to press after it. */
function story(state: Partial<HudState>, before?: (hud: StoryHud) => void, seconds = 0.4): () => void {
  const hud = new StoryHud(ui);
  hud.scene('hud.altitude_arches', 'story.objectives.a1_nest');
  before?.(hud);
  for (let t = 0; t < seconds; t += 0.1) hud.update({ ...calm, ...state }, camera, 0.1);
  return () => hud.update({ ...calm, ...state }, camera, 0.1);
}
function hurried(state: Partial<HudState>): () => void {
  const go = story(state, (hud) => { hud.say([speech]); hud.offerHurry(); }, 1);
  const sign = document.querySelector('.skip')!, words = document.createElement('span');
  words.textContent = 'Hold this down to let the scene run by.';
  sign.classList.remove('wordless');
  sign.querySelectorAll('span').forEach((old) => old.remove());
  sign.append(words);
  return go;
}
const flight = (more: Partial<FlightState>) => ({ position: { x: 0, y: 312, z: 1600 }, airspeed: 31, bank: 0, pitch: 0, effort: 0, tuck: 0, flare: 0, ...more }) as FlightState;
const none = { stall: false, edge: false, crash: false, thermal: false, jet: false };
function fly(notice: Partial<typeof none>, seconds: number, state: Partial<FlightState> = {}) {
  localStorage.removeItem('dragonsky.learnt');
  const hud = flightHud(ui);
  for (let t = 0; t < seconds; t += 0.1) hud.show(flight(state), { ...none, ...notice }, 0.1);
  return hud;
}
function fight(notice: object, vigour: number, locked: boolean, storm?: number, teaches = true, seconds = 0.4, along?: () => void): void {
  const place = document.createElement('div');
  if (teaches) ui.append(place);
  const air = teaches ? flightHud(place) : undefined;
  const hud = new FightHud(ui, teaches), rival = (x: number, y: number, far: number, plan: string, left: number) => ({ state: { position: at(x, y, far) }, vigour: left, mind: { plan } });
  const rivals = [rival(0.42, 0.34, 90, 'breathe', 0.6), rival(-0.5, 0.42, 200, 'chase', 1), rival(-1.7, 0.1, 160, 'chase', 1)];
  const skirmish = { hunted: true, notice: { downed: false, incoming: false, staggered: false, cleared: false, ...notice }, fight: { rivals, target: rivals[0], locked, storm: { awake: storm !== undefined, charge: storm ?? 0, drinking: false }, vael: { vigour, breath: 0.72, state: { spinSide: 0 } } } } as unknown as Skirmish;
  for (let t = 0; t < seconds; t += 0.1) { hud.show(skirmish, camera, 0.1); if (air) air.show(flight({}), none, 0.1, true); else along?.(); }
}
/** The displays of Act III lie inside the story's own. */
function trial(show: (hud: TrialHud) => void): void {
  const go = story({ flying: { speed: 31, height: 1650 } }, undefined, 7.5);
  show(new TrialHud(document.querySelector<HTMLElement>('.story')!));
  for (let i = 0; i < 8; i++) go();
}
const bought: RoostState = { ...roostOf({ scene: 'a4_maelstrom' }), marks: 3, gear: { saddle: { cost: 2, state: 'fitted' }, fin: { cost: 3, state: 'open' }, winch: { cost: 4, state: 'costly' } } };
const roost = (state: RoostState, tab?: 'armory' | 'journal') => openRoost(ui, { state: () => state, fit: () => state, preview: nothing }, nothing, tab);

const STATES: Record<string, () => void> = {
  title: () => title(tale),
  title_new: () => title({ state: 'new', acts: [] }),
  title_free: () => { title({ state: 'new', acts: [] }); [...document.querySelectorAll<HTMLElement>('.free .plate')][0]!.focus(); },
  ask: () => { title(tale); [...document.querySelectorAll<HTMLElement>('.menu .plate')][1]!.click(); },
  settings: () => { title(tale); openSettings(ui, settings, nothing); },
  controls: () => { title(tale); openControls(ui, settings, nothing); },
  controls_pad: () => { used('pad'); title(tale); openControls(ui, settings, nothing); },
  credits: () => { title(tale); openCredits(ui); },
  pause: () => { pauseDialog(ui, settings, { settings: nothing, resume: nothing, title: nothing, retry: nothing }, { place: 'hud.altitude_arches', objective: 'story.objectives.a2_first_flight' }); },
  stable: () => roost(roostOf({ scene: 'a2_raid' })),
  armory: () => roost(bought, 'armory'),
  armory_locked: () => roost(roostOf({ scene: 'a2_raid' }), 'armory'),
  journal: () => roost(roostOf({ scene: 'a3_welcome' }), 'journal'),
  flight: () => { fly({}, 6); },
  flight_warn: () => { fly({ stall: true }, 6, { airspeed: 9 }); },
  flight_news: () => { fly({ thermal: true }, 2); },
  fight: () => fight({ incoming: true }, 0.8, true),
  fight_press: () => fight({ incoming: true }, 0.8, true, undefined, true, 2.5),
  fight_low: () => fight({}, 0.22, false, 0.7),
  story_goal: () => story({ marks: [goal], hint: { text: 'tutorial.glider_steer', keys: STEER_KEYS }, flying: { speed: 14, height: 268 } }, undefined, 7.5),
  story_edge: () => story({ marks: [{ at: at(1.6, 0.1, 90), kind: 'goal' }], hint: { text: 'tutorial.grapple', keys: FOOT_KEYS.tool } }, undefined, 7.5),
  story_shy: () => story({ marks: [{ at: at(-0.75, 0.82, 90), kind: 'goal' }] }),
  story_speech: () => story({ quiet: true }, (hud) => hud.say([speech]), 0.9),
  story_talk: () => story({ hint: { text: 'tutorial.feed', keys: FOOT_KEYS.use } }, (hud) => hud.say([speech])),
  story_pad: () => { used('pad'); story({ marks: [goal], hint: { text: 'tutorial.dive', keys: [KEYS.tuck[0]] }, flying: { speed: 38, height: 268 } }, undefined, 7.5); },
  story_lynx: () => story({ marks: [{ at: at(-0.3, -0.1, 6), kind: 'danger' }], tally: { gone: 1, of: 3, jostles: 1, lives: 3, charge: 1 }, hint: { text: 'tutorial.torch', keys: FOOT_KEYS.tool } }, undefined, 7.5),
  story_raid: () => { const along = story({ marks: [{ at: at(0.3, 0.3, 90), kind: 'danger' }, { at: at(-0.4, 0.2, 60), kind: 'goal' }], flying: { speed: 27, height: 330 } }); fight({ incoming: true }, 0.55, true, undefined, false, 0.4, along); },
  story_card: () => story({}, (hud) => hud.title('story.act_2_title', 5)),
  story_mist: () => { story({ curtain: 1 }, (hud) => hud.title('story.act_1_title', 5)); document.querySelector('.curtain')!.classList.add('misty'); document.querySelector('.card')!.classList.add('dark'); },
  /** Everything of the game at once and in motion, for tests/menus.play.mjs. */
  steady: () => {
    const root = (): HTMLElement => { const node = document.createElement('div'); ui.append(node); return node; };
    const air = flightHud(root()), tale = new StoryHud(root()), wild = new FightHud(root());
    const goal: Mark = { at: at(0, 0, 100), kind: 'goal' }, danger: Mark = { at: at(0, 0, 60), kind: 'danger' };
    const rival = { state: { position: at(0.4, 0.3, 90) }, vigour: 1, mind: { plan: 'chase' } };
    const vael = { vigour: 1, breath: 1, state: { spinSide: 0 } };
    let t = 0;
    const frame = () => {
      t += 1 / 60;
      const swing = Math.sin(t * 2), speed = 25 + 12 * swing;
      air.show(flight({ airspeed: speed, position: { x: 0, y: 300 + 80 * swing, z: 1600 } }), none, 1 / 60);
      goal.at.copy(at(swing * 1.4, 0.3 * swing, 100));
      danger.at.copy(at(-swing, 0.2, 60));
      tale.update({ ...calm, marks: [goal, danger], flying: { speed, height: 300 + 80 * swing } }, camera, 1 / 60);
      rival.state.position.copy(at(swing * 1.3, 0.3, 90));
      vael.vigour = 0.6 + 0.3 * swing;
      vael.breath = 0.5 - 0.4 * swing;
      wild.show({ hunted: true, notice: {}, fight: { rivals: [rival], target: rival, storm: { awake: true, charge: 0.5 + 0.4 * swing, drinking: false }, locked: swing > 0, vael } } as unknown as Skirmish, camera);
    };
    frame();
    (window as unknown as { play: (n: number) => Promise<number> }).play = async (n) => {
      for (let i = 0; i < n; i++) { frame(); await new Promise(requestAnimationFrame); }
      return n;
    };
  },
  lesson_talk: () => { localStorage.removeItem('dragonsky.learnt'); story({ does: { walk: false, look: false }, marks: [goal] }, (hud) => hud.say([speech])); },
  lesson_walk: () => { localStorage.removeItem('dragonsky.learnt'); story({ does: { walk: false, look: false }, marks: [goal] }, undefined, 0.6); },
  lesson_look: () => { localStorage.setItem('dragonsky.learnt', 'walk'); story({ does: { walk: false, look: false }, marks: [goal] }, undefined, 0.6); },
  hurry: () => { story({ quiet: true }, (hud) => { hud.say([speech]); hud.offerHurry(); }); },
  // The sign that a scene may run by, with everything that can be there at the same time, and with the longest words that it may get
  hurry_walk: () => { hurried({ hint: { text: 'tutorial.feed', keys: FOOT_KEYS.use }, marks: [goal] }); },
  hurry_air: () => { hurried({ marks: [goal], flying: { speed: 131, height: 1650 } }); },
  hurry_trial: () => {
    const go = hurried({ marks: [goal], flying: { speed: 131, height: 1650 } }), hud = new TrialHud(document.querySelector<HTMLElement>('.story')!);
    hud.begin(58.4);
    hud.run({ next: 3, time: 41.27, missed: 0, course: { gates: Array(8), times: [50, 65, 90] } } as unknown as Run);
    go();
  },
  hurry_fight: () => { const along = hurried({ marks: [{ at: at(0.3, 0.3, 90), kind: 'danger' }], flying: { speed: 131, height: 330 } }); fight({ incoming: true }, 0.55, true, undefined, false, 0.4, along); },
  hurry_lynx: () => { hurried({ tally: { gone: 1, of: 3, jostles: 1, lives: 3, charge: 1 } }); },
  boss: () => { story({ boss: { name: 'combat.boss_ignis_maw', left: 0.78 }, flying: { speed: 41, height: 1480 } }, undefined, 0.4); fight({ incoming: true }, 0.8, true, undefined, false); },
  mouse_sign: () => { story({ marks: [goal] }, undefined, 7.5); const sign = new MouseSign(document.body); for (let i = 0; i < 5; i++) sign.show(true, 0.5); },
  watch_calm: () => story({ watch: { near: false, seen: 0 } }, undefined, 7.5),
  watch_near: () => story({ watch: { near: true, seen: 0.55 } }, undefined, 0.6),
  bout: () => story({ bars: [{ name: 'names.astrid', left: 0.7, foe: true }, { name: 'names.vael', left: 0.3, foe: false }], flying: { speed: 31, height: 1650 } }, undefined, 7.5),
  trial_brief: () => trial((hud) => hud.brief('rings')),
  trial_run: () => trial((hud) => { hud.begin(58.4); hud.run({ next: 3, time: 41.27, missed: 0, course: { gates: Array(8), times: [50, 65, 90] } } as unknown as Run); }),
  trial_first: () => trial((hud) => { hud.begin(undefined); hud.run({ next: 1, time: 8.1, missed: 3, course: { gates: Array(8), times: [50, 65, 90] } } as unknown as Run); }),
  trial_won: () => trial((hud) => hud.result({ medal: 3, time: 47.31, marks: 2, record: true })),
  trial_bronze: () => trial((hud) => hud.result({ medal: 1, time: 87.3, marks: 1, record: false })),
  trial_lost: () => trial((hud) => hud.result(undefined)),
  shop: () => trial(() => new ShopCard(document.querySelector('.story')!).show({ marks: 3, gear: [], has: () => false, affords: () => true } as unknown as Winnings, 'fin')),
  shop_poor: () => trial(() => new ShopCard(document.querySelector('.story')!).show({ marks: 1, gear: [], has: () => false, affords: () => false } as unknown as Winnings, 'winch')),
  veil: () => new Veil(document.body, 'ui.boot.loading').progress(0.62),
};
const speech = 'dialogue.a1_hum.04_kael' as never;

const params = new URLSearchParams(location.search);
document.getElementById('view')!.style.cssText = `position:fixed;inset:0;background:url(${params.get('back')}) center/cover`;
document.documentElement.style.setProperty('--text', params.get('text') ?? '1');
startMenus();
STATES[params.get('state')!]!();
(window as unknown as { ready: boolean }).ready = true;

import { t, written, type CopyKey } from '../core/copy';
import { DEFAULTS, QUALITIES, SENSITIVITY, TEXT_SIZES, type Quality, type Settings, type Volumes } from '../core/settings';
import { bindKeys, changedKeys, FOOT_KEYS, FOOT_PAD, KEYS, PAD, rebind } from '../play/controls';
import { ZONES, type ZoneId } from '../world/zones';
import { openCredits } from './credits';
import { device } from './device';
import { button, el, named } from './dom';
import { icon, type IconName } from './icons';
import { ask, captureKey, entry, openPanel, perDevice } from './menus';
import { keyCaps, padCap, stickCap } from './prompts';
import { wordmark } from './wordmark';

export function bootScreen(root: HTMLElement, key: CopyKey): void {
  const screen = el('div', 'boot', undefined, el('p', '', key));
  screen.setAttribute('role', 'status');
  root.replaceChildren(screen);
}

const html = (node: Element) => node as HTMLElement;

const QUALITY_KEYS: Record<Quality, CopyKey> = {
  performance: 'ui.settings.quality_performance',
  balanced: 'ui.settings.quality_balanced',
  cinematic: 'ui.settings.quality_cinematic',
  ultra: 'ui.settings.quality_ultra',
};
const VOLUMES: [keyof Volumes, CopyKey, IconName][] = [
  ['music', 'ui.settings.volume_music', 'horn'], ['effects', 'ui.settings.volume_creatures', 'wing'], ['ambience', 'ui.settings.volume_effects', 'wind'],
];

/** One setting: what it is on the left, what it can be on the right. A setting whose name is not written yet is left out: nobody could tell what it does. */
function row(key: CopyKey, control: HTMLElement, sign?: IconName): HTMLElement {
  return el('div', 'row', undefined, el('span', 'what', undefined, ...(sign ? [html(icon(sign))] : []), el('span', '', key)), control);
}

function choices<T extends string | number>(name: string, key: CopyKey, all: readonly T[], now: T, face: (value: T) => Node, pick: (value: T) => void, spoken?: (value: T) => string): HTMLElement {
  const group = named(el('div', 'choices', undefined, ...all.map((value) => {
    const input = el('input');
    input.type = 'radio';
    input.name = name;
    input.checked = value === now;
    if (spoken) input.setAttribute('aria-label', spoken(value));
    input.addEventListener('change', () => pick(value));
    return el('label', '', undefined, input, face(value));
  })), key);
  group.setAttribute('role', 'radiogroup');
  return group;
}

function toggle(key: CopyKey, now: boolean, pick: (on: boolean) => void): HTMLElement {
  const input = named(el('input'), key);
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.checked = now;
  input.addEventListener('change', () => pick(input.checked));
  return el('label', 'switch', undefined, input, el('span', 'off', 'ui.settings.off'), el('i'), el('span', 'on', 'ui.settings.on'));
}

function slider(key: CopyKey, now: number, pick: (value: number) => void, { least, most, step }: { least: number; most: number; step: number } = { least: 0, most: 1, step: 0.05 }): HTMLElement {
  const input = named(el('input'), key), fill = el('i');
  Object.assign(input, { type: 'range', min: String(least), max: String(most), step: String(step) });
  input.value = String(now);
  const show = () => { fill.style.transform = `scaleX(${(Number(input.value) - least) / (most - least)})`; };
  input.addEventListener('input', () => { show(); pick(Number(input.value)); });
  show();
  return el('div', 'slider', undefined, el('span', 'track', undefined, fill), input);
}

export function openSettings(root: HTMLElement, settings: Settings, onChange: (s: Settings) => void): void {
  const change = (part: Partial<Settings>) => { Object.assign(settings, part); onChange(settings); };
  openPanel(root, 'settings', 'ui.title_screen.cta_settings', ({ dialog, body }) => {
    const fill = () => {
      const calm = settings.calm ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
      const quality = choices('quality', 'ui.settings.quality_label', QUALITIES, settings.quality, (tier) => (written(QUALITY_KEYS[tier]) ? el('span', '', QUALITY_KEYS[tier]) : Object.assign(el('span'), { textContent: `${t(QUALITY_KEYS.cinematic)}\u00a0+` })), (tier) => change({ quality: tier }));
      const group = (heading: CopyKey, ...rows: HTMLElement[]) => el('section', '', undefined, el('h3', '', heading), el('div', '', undefined, ...rows));
      body.replaceChildren(
        group('ui.settings.heading_graphics', quality),
        group('ui.settings.heading_audio', ...VOLUMES.filter(([, key]) => written(key)).map(([bus, key, sign]) => row(key, slider(key, settings.volumes[bus], (value) => change({ volumes: { ...settings.volumes, [bus]: value } })), sign))),
        group('ui.settings.heading_flight',
          row(MOUSE_KEY(), slider(MOUSE_KEY(), settings.sensitivity, (sensitivity) => change({ sensitivity }), SENSITIVITY), 'mouse'),
          row('ui.settings.invert_pitch', toggle('ui.settings.invert_pitch', settings.invertPitch, (on) => change({ invertPitch: on }))),
          el('div', 'row', undefined, entry('ui.controls.title', () => openControls(root, settings, onChange)))),
        group('ui.settings.heading_comfort',
          row(TEXT_KEY(), choices('text', TEXT_KEY(), TEXT_SIZES, settings.textSize as (typeof TEXT_SIZES)[number], (size) => { const letter = icon('letter'); letter.style.scale = String(0.62 * size); return letter; }, (size) => change({ textSize: size }), (size) => `${Math.round(size * 100)}%`)),
          row('ui.settings.calm_camera', toggle('ui.settings.calm_camera', calm, (on) => change({ calm: on })))),
        el('footer', '', undefined, entry('ui.settings.close', () => dialog.close()), entry('ui.settings.reset', () => {
          change({ ...structuredClone(DEFAULTS), calm: undefined });
          bindKeys({});
          fill();
        })),
      );
    };
    fill();
  });
}
/** Until its own words are written, the setting for all text goes by the older name. */
const TEXT_KEY = (): CopyKey => (written('ui.settings.text_size') ? 'ui.settings.text_size' : 'ui.settings.subtitle_size');

/** The same for the mouse, which turns the view on foot as well. */
const MOUSE_KEY = (): CopyKey => (written('ui.settings.mouse_sensitivity') ? 'ui.settings.mouse_sensitivity' : 'ui.settings.sensitivity');

/** Every action in the air and on foot, with where its keys are kept. */
const AIR: [keyof typeof KEYS, CopyKey][] = [
  ['up', 'ui.controls.pitch_up'], ['down', 'ui.controls.pitch_down'], ['left', 'ui.controls.roll_left'], ['right', 'ui.controls.roll_right'],
  ['beat', 'ui.controls.flap'], ['tuck', 'ui.controls.tuck'], ['flare', 'ui.controls.brake'], ['gust', 'ui.controls.gust'], ['breath', 'ui.controls.breath'], ['lock', 'ui.controls.lock_on'], ['vault', 'ui.controls.vault'],
];
const FOOT: [keyof typeof FOOT_PAD, CopyKey][] = [
  ['run', 'ui.controls.move'], ['jump', 'ui.controls.jump'], ['use', 'ui.controls.interact'], ['tool', 'ui.controls.grapple'], ['burst', 'ui.controls.spark'],
];

export function openControls(root: HTMLElement, settings: Settings, onChange: (s: Settings) => void): void {
  openPanel(root, 'controls', 'ui.controls.title', ({ dialog, body }) => {
    let shown: 'keys' | 'pad' = device();
    const say = el('p', 'asking');
    say.setAttribute('role', 'status');
    const line = (name: string, key: CopyKey, codes: readonly string[], pad: HTMLElement[]) => {
      if (!written(key)) return [];
      const words = el('span', '', key);
      if (shown === 'pad') return [el('li', '', undefined, words, el('span', 'keys', undefined, ...pad))];
      const node = el('button', 'plate', undefined, words, el('span', 'keys', undefined, ...keyCaps(codes)));
      node.type = 'button';
      node.dataset.name = name;
      node.addEventListener('click', () => {
        node.classList.add('waiting');
        say.replaceChildren(el('span', '', 'ui.controls.rebind'));
        captureKey((code) => {
          captureKey(undefined);
          say.replaceChildren();
          if (code) {
            rebind(name, code);
            settings.keys = changedKeys();
            onChange(settings);
          }
          fill(name);
        });
      });
      return [el('li', '', undefined, node)];
    };
    const swap = { up: 'down', down: 'up' } as const;
    const fill = (focus?: string) => {
      const tabs = el('div', 'tabs', undefined, ...([['keys', 'ui.controls.keyboard'], ['pad', 'ui.controls.gamepad']] as const).map(([kind, key]) => {
        const tab = button(key, () => { shown = kind; fill(kind); });
        tab.dataset.name = kind;
        tab.setAttribute('aria-pressed', String(shown === kind));
        if (shown === kind) tab.dataset.first = '';
        return tab;
      }));
      const air = AIR.flatMap(([action, key]) => {
        // With pitch inverted, the two pitch keys change places
        const from = settings.invertPitch && (action === 'up' || action === 'down') ? swap[action] : action;
        const steers = action === 'up' || action === 'down' || action === 'left' || action === 'right';
        return line(`air.${from}`, key, KEYS[from], steers ? [stickCap(action === 'left' || action === 'right')] : [padCap(PAD[action as 'beat'][0])]);
      });
      const foot = FOOT.flatMap(([action, key]) => line(`foot.${action}`, key, FOOT_KEYS[action], [...(action === 'run' ? [stickCap()] : []), padCap(FOOT_PAD[action][0]!)]));
      const escape = el('li', '', undefined, el('span', 'fixed', undefined, el('span', '', 'ui.controls.pause'), el('span', 'keys', undefined, ...(shown === 'pad' ? [padCap(PAD.pause)] : keyCaps(KEYS.pause.slice(0, 1))))));
      body.replaceChildren(tabs, el('div', 'lists', undefined, el('ul', '', undefined, ...air), el('ul', '', undefined, ...foot, escape)), say,
        el('footer', '', undefined, entry('ui.settings.close', () => dialog.close()), entry('ui.controls.reset', () => { bindKeys({}); settings.keys = {}; onChange(settings); fill(); })));
      if (focus) body.querySelector<HTMLElement>(`[data-name="${focus}"]`)?.focus();
    };
    fill();
  });
}

/** What the title says about the story. */
export interface Tale {
  /** new: nothing saved yet. going: a scene waits. ahead: everything built so far is played. broken: the save cannot be read. */
  state: 'new' | 'going' | 'ahead' | 'broken';
  /** Where the saved game goes on. */
  act?: CopyKey | undefined;
  place?: CopyKey | undefined;
  /** Acts that are behind the player, each with its first scene. */
  acts: readonly { title: CopyKey; scene: string }[];
}

export function titleScreen(
  root: HTMLElement, settings: Settings, zone: ZoneId | undefined, tale: Tale,
  on: { zone: (zone: ZoneId) => void; settings: (s: Settings) => void; fly: () => void; begin: (scene?: string) => void; resume: () => void; roost?: () => void },
): void {
  const { state, act, place, acts } = tale;
  const start = () => {
    if (state !== 'going') return on.begin();
    ask(root, 'ui.title_screen.cta_start', 'ui.saves.new_confirm', 'ui.title_screen.cta_start', 'ui.settings.close', () => on.begin());
  };
  const reaches = (Object.keys(ZONES) as ZoneId[]).map((id) => {
    const node = button(ZONES[id].label, () => {
      reaches.forEach((b) => b.setAttribute('aria-pressed', String(b === node)));
      on.zone(id);
    });
    node.setAttribute('aria-pressed', String(id === zone));
    return node;
  });
  const chooseAct = () => openPanel(root, 'acts', 'ui.saves.act_select', ({ dialog, body }) => body.append(el('nav', 'menu', undefined,
    ...acts.map(({ title, scene }) => entry(title, () => ask(root, title, 'ui.saves.new_confirm', 'ui.title_screen.cta_start', 'ui.settings.close', () => on.begin(scene)))),
    entry('ui.settings.close', () => dialog.close()))));
  const menu = el('nav', 'menu', undefined,
    ...(state === 'going' ? [entry('ui.title_screen.cta_continue', on.resume, [...(act ? [el('span', '', act)] : []), ...(place ? [el('span', 'where', place)] : [])])] : []),
    entry('ui.title_screen.cta_start', start, state === 'broken' ? [el('span', '', 'ui.saves.broken')] : state === 'ahead' ? [el('span', '', 'ui.title_screen.story_locked')] : []),
    ...(acts.length ? [entry('ui.saves.act_select', chooseAct)] : []),
    el('div', 'free', undefined, entry('ui.title_screen.cta_free_flight', on.fly), named(el('div', 'reaches', undefined, ...reaches), 'ui.title_screen.survey_label')),
    ...(on.roost ? [entry('ui.roost.sanctuary_title', on.roost)] : []),
    entry('ui.title_screen.cta_settings', () => openSettings(root, settings, on.settings)),
    entry('ui.credits.title', () => openCredits(root)),
  );
  menu.querySelector('.reaches')!.setAttribute('role', 'group');
  const name = el('h1', '', undefined, el('span', 'hidden', 'ui.title_screen.game_title'), html(wordmark()));
  const screen = el('main', 'title', undefined, el('header', '', undefined, name, el('p', '', 'ui.title_screen.tagline')), menu);
  root.replaceChildren(screen);
  perDevice(screen, () => undefined);
  menu.querySelector<HTMLElement>('button')?.focus();
}

/** Opens over the game. Closing it by any route other than the title button plays on. */
export function pauseDialog(
  root: HTMLElement, settings: Settings,
  on: { settings: (s: Settings) => void; resume: () => void; retry?: () => void; title: () => void },
  /** The mission, for those who have forgotten it. */
  mission?: { place: CopyKey; objective: CopyKey },
): HTMLDialogElement {
  let choice = on.resume;
  return openPanel(root, 'pause', 'ui.pause.title', ({ dialog, body }) => {
    const leave = (then: () => void) => { choice = then; dialog.close(); };
    body.append(
      ...(mission ? [el('section', 'mission', undefined, el('h3', '', mission.place), el('p', '', mission.objective))] : []),
      el('nav', 'menu', undefined,
        entry('ui.pause.resume', () => dialog.close()),
        ...(on.retry ? [entry('ui.pause.retry', () => leave(on.retry!))] : []),
        entry('ui.title_screen.cta_settings', () => openSettings(root, settings, on.settings)),
        entry('ui.pause.controls', () => openControls(root, settings, on.settings)),
        entry('ui.pause.quit', () => {
          // Only the story has something to lose
          if (on.retry) ask(root, 'ui.pause.quit', 'ui.pause.quit_confirm', 'ui.pause.yes', 'ui.pause.no', () => leave(on.title));
          else leave(on.title);
        })));
  }, () => choice());
}

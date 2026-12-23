import type { CopyKey } from '../core/copy';
import { QUALITIES, type Quality, type Settings } from '../core/settings';
import { ZONES, type ZoneId } from '../world/zones';
import { button, el } from './dom';

export function bootScreen(root: HTMLElement, key: CopyKey): void {
  const screen = el('div', 'boot', undefined, el('p', '', key));
  screen.setAttribute('role', 'status');
  root.replaceChildren(screen);
}

const QUALITY_KEYS: Record<Quality, CopyKey> = {
  performance: 'ui.settings.quality_performance',
  balanced: 'ui.settings.quality_balanced',
  cinematic: 'ui.settings.quality_cinematic',
};

function settingsDialog(settings: Settings, onChange: (s: Settings) => void): HTMLDialogElement {
  const quality = el('fieldset', '', undefined, el('legend', '', 'ui.settings.quality_label'));
  for (const tier of QUALITIES) {
    const input = el('input');
    input.type = 'radio';
    input.name = 'quality';
    input.checked = settings.quality === tier;
    input.addEventListener('change', () => {
      settings.quality = tier;
      onChange(settings);
    });
    quality.append(el('label', '', undefined, input, el('span', '', QUALITY_KEYS[tier])));
  }
  const invert = el('input');
  invert.type = 'checkbox';
  invert.checked = settings.invertPitch;
  invert.addEventListener('change', () => {
    settings.invertPitch = invert.checked;
    onChange(settings);
  });
  const flight = el('fieldset', '', undefined, el('label', '', undefined, invert, el('span', '', 'ui.settings.invert_pitch')));

  const heading = el('h2', '', 'ui.title_screen.cta_settings');
  heading.id = 'settings-heading';
  const dialog: HTMLDialogElement = el('dialog', '', undefined, heading, quality, flight, button('ui.settings.close', () => dialog.close()));
  dialog.setAttribute('aria-labelledby', heading.id);
  return dialog;
}

export function titleScreen(
  root: HTMLElement, settings: Settings, zone: ZoneId,
  on: { zone: (zone: ZoneId) => void; settings: (s: Settings) => void },
): void {
  const dialog = settingsDialog(settings, on.settings);
  // Flight arrives in Milestone 3 and the story in Milestone 5, so those buttons stay disabled until then.
  const menu = el('nav', 'menu', undefined,
    button('ui.title_screen.cta_start'),
    button('ui.title_screen.cta_free_flight'),
    el('p', '', 'ui.title_screen.story_locked'),
    button('ui.title_screen.cta_settings', () => dialog.showModal()),
  );

  const zones = el('div', 'zones');
  const zoneButtons = (Object.keys(ZONES) as ZoneId[]).map((id) => {
    const node = button(ZONES[id].label, () => {
      zoneButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === node)));
      on.zone(id);
    });
    node.setAttribute('aria-pressed', String(id === zone));
    return node;
  });
  zones.append(...zoneButtons);

  root.replaceChildren(
    el('main', 'title', undefined,
      el('header', '', undefined, el('h1', '', 'ui.title_screen.game_title'), el('p', '', 'ui.title_screen.tagline')),
      menu,
      el('section', '', undefined, el('p', '', 'ui.title_screen.survey_label'), zones),
    ),
    dialog,
  );
}

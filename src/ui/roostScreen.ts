import type { Gear } from '../characters/rider';
import type { CopyKey } from '../core/copy';
import { button, el, words } from './dom';
import { Meter } from './hudParts';
import { icon, type IconName } from './icons';
import { entry, openPanel } from './menus';
import { journalText, type JournalId, type RoostHost, type RoostState } from './roostState';

const GEAR: [Gear, IconName, CopyKey, CopyKey][] = [
  ['saddle', 'saddle', 'ui.roost.upgrade_saddle_title', 'ui.roost.upgrade_saddle_desc'],
  ['fin', 'fin', 'ui.roost.upgrade_tail_fin_title', 'ui.roost.upgrade_tail_fin_desc'],
  ['winch', 'lantern', 'ui.roost.upgrade_winch_title', 'ui.roost.upgrade_winch_desc'],
];
const TIERS = ['ui.roost.evolution_tier_0', 'ui.roost.evolution_tier_1', 'ui.roost.evolution_tier_2', 'ui.roost.evolution_tier_3'] as const satisfies readonly CopyKey[];
const NEWS: Partial<Record<RoostState['tier'], CopyKey>> = { 0: 'ui.roost.too_small', 1: 'ui.roost.grown_1', 2: 'ui.roost.grown_2', 3: 'ui.roost.grown_3' };
const html = (node: Element) => node as HTMLElement;

type Tab = 'stable' | 'armory' | 'journal';
const TABS: [Tab, CopyKey][] = [['stable', 'names.vael'], ['armory', 'ui.roost.academy_armory_title'], ['journal', 'codex.title']];

/** Home: how Vael is growing, the armory, and the field log. A narrow leaf at the left, so that Vael stays in full view beside it. */
export function openRoost(root: HTMLElement, host: RoostHost, closed: () => void, first: Tab = 'stable'): void {
  openPanel(root, 'roost', 'ui.roost.sanctuary_title', ({ dialog, body }) => {
    let tab = first, page: JournalId | undefined, state = host.state();
    const pages: Record<Tab, () => HTMLElement[]> = {
      stable() {
        const { tier, fed } = state, meal = new Meter('fed', 'ui.roost.fed_label');
        if (fed) meal.set(fed.now / fed.wanted);
        return [
          el('ol', 'tiers', undefined, ...TIERS.map((key, i) => {
            const item = el('li', i < tier ? 'past' : i === tier ? 'now' : 'ahead', undefined, html(icon('diamond')), el('span', '', key));
            if (i === tier) item.setAttribute('aria-current', 'step');
            return item;
          })),
          ...(fed ? [el('div', 'row', undefined, el('span', 'what', 'ui.roost.fed_label'), meal.node)] : []),
          ...(NEWS[tier] ? [el('p', '', NEWS[tier])] : []),
        ];
      },
      armory() {
        const purse = el('p', 'purse', undefined, el('span', '', 'ui.roost.cost_label'), words('b', '', String(state.marks)), html(icon('mark')));
        return [purse, ...GEAR.map(([gear, sign, title, text]) => {
          const { cost, state: how } = state.gear[gear], price = el('span', 'price', undefined, words('b', '', String(cost)), html(icon('mark')));
          const node = el('button', `gear plate is-${how}`, undefined, html(icon(sign)), el('span', 'name', title), how === 'fitted' ? html(icon('tick', 'done')) : price, el('span', 'about', text),
            el('span', 'how', how === 'fitted' ? 'ui.roost.fitted' : how === 'open' ? 'ui.roost.fit' : how === 'costly' ? 'ui.roost.too_costly' : 'ui.roost.locked'));
          node.type = 'button';
          node.dataset.name = gear;
          // It can be looked at in any case, so it is never switched off
          if (how !== 'open') node.setAttribute('aria-disabled', 'true');
          node.addEventListener('focus', () => host.preview(gear));
          node.addEventListener('blur', () => host.preview(undefined));
          node.addEventListener('click', () => {
            if (state.gear[gear].state !== 'open') return;
            state = host.fit(gear);
            fill(gear);
          });
          return node;
        })];
      },
      journal() {
        if (!state.journal.length) return [el('p', '', 'codex.empty')];
        page ??= state.journal.at(-1);
        const text = el('article', '', undefined, el('h3', '', `codex.titles.${page!}`), el('p', '', journalText(page!)));
        return [el('div', 'log', undefined, ...[...state.journal].reverse().map((id) => {
          const node = button(`codex.titles.${id}`, () => { page = id; fill(id); });
          node.dataset.name = id;
          node.setAttribute('aria-pressed', String(id === page));
          return node;
        })), text];
      },
    };
    const fill = (focus?: string) => {
      const tabs = el('div', 'tabs', undefined, ...TABS.map(([id, key]) => {
        const node = button(key, () => { tab = id; host.preview(undefined); fill(id); });
        node.dataset.name = id;
        node.setAttribute('aria-pressed', String(id === tab));
        if (id === tab) node.dataset.first = '';
        return node;
      }));
      body.replaceChildren(tabs, el('div', `page ${tab}`, undefined, ...pages[tab]()), el('footer', '', undefined, entry('ui.settings.close', () => dialog.close())));
      if (focus) body.querySelector<HTMLElement>(`[data-name="${focus}"]`)?.focus();
    };
    fill();
  }, () => { host.preview(undefined); closed(); });
}

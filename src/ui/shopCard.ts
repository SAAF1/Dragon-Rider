import type { CopyKey } from '../core/copy';
import { PRICES, type Piece } from '../play/gear';
import type { Winnings } from '../story/save';
import { el } from './dom';

const TITLES: Record<Piece, CopyKey> = { saddle: 'ui.roost.upgrade_saddle_title', fin: 'ui.roost.upgrade_tail_fin_title', winch: 'ui.roost.upgrade_winch_title' };
const TEXTS: Record<Piece, CopyKey> = { saddle: 'ui.roost.upgrade_saddle_desc', fin: 'ui.roost.upgrade_tail_fin_desc', winch: 'ui.roost.upgrade_winch_desc' };

/** What a stand in the armory holds, for whoever steps up to it. A stand-in until the armory has a screen of its own. */
export class ShopCard {
  private readonly marks = el('strong');
  private readonly purse = el('p', 'purse', undefined, el('span', '', 'hud.wind_marks_label'), this.marks);
  private readonly card = el('section', 'trial shop');
  private readonly node = el('div', 'trials', undefined, this.purse, this.card);
  private shown = '';

  constructor(root: HTMLElement) {
    this.clear();
    root.append(this.node);
  }

  clear(): void {
    this.purse.hidden = this.card.hidden = true;
    this.shown = '';
  }

  /** piece: the one before the player, if any. */
  show(won: Winnings, piece: Piece | undefined): void {
    const id = `${piece}${won.marks}${won.gear.length}`;
    if (id === this.shown) return;
    this.shown = id;
    this.purse.hidden = false;
    this.marks.textContent = String(won.marks);
    this.card.hidden = !piece;
    if (!piece) return;
    const price = el('strong');
    price.textContent = String(PRICES[piece]);
    this.card.replaceChildren(el('h2', '', TITLES[piece]), el('p', '', TEXTS[piece]),
      won.has(piece) ? el('p', 'record', 'ui.roost.fitted') : el('p', 'figures', undefined, el('span', '', 'ui.roost.cost_label'), price),
      ...(!won.has(piece) && !won.affords(piece) ? [el('p', 'poor', 'ui.roost.too_costly')] : []));
  }
}

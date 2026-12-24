import type { CopyKey } from '../core/copy';
import { PRICES, type Piece } from '../play/gear';
import type { Winnings } from '../story/save';
import { el, words } from './dom';
import { Fade } from './hudParts';
import { icon } from './icons';

const TITLES: Record<Piece, CopyKey> = { saddle: 'ui.roost.upgrade_saddle_title', fin: 'ui.roost.upgrade_tail_fin_title', winch: 'ui.roost.upgrade_winch_title' };
const TEXTS: Record<Piece, CopyKey> = { saddle: 'ui.roost.upgrade_saddle_desc', fin: 'ui.roost.upgrade_tail_fin_desc', winch: 'ui.roost.upgrade_winch_desc' };
const mark = () => icon('mark') as Element as HTMLElement;

/** What a stand in the armory holds, on a tag of leather beside whoever steps up to it, and the purse. The roost's armory shows the same as a list. */
export class ShopCard {
  private readonly marks = words('b', '', '');
  private readonly purse = el('p', 'purse', undefined, el('span', 'name', 'hud.wind_marks_label'), this.marks, mark());
  private readonly purseFade = new Fade(this.purse);
  private readonly card = el('section', 'tag');
  private readonly cardFade = new Fade(this.card);
  private shown = '';

  constructor(root: HTMLElement) {
    this.card.setAttribute('role', 'status');
    root.append(el('div', 'shop', undefined, this.purse, this.card));
  }

  clear(): void {
    this.purseFade.set(false);
    this.cardFade.set(false);
    this.shown = '';
  }

  /** piece: the one before the player, if any. */
  show(won: Winnings, piece: Piece | undefined): void {
    const id = `${piece}${won.marks}${won.gear.length}`;
    if (id === this.shown) return;
    this.shown = id;
    this.purseFade.set(true);
    this.marks.textContent = String(won.marks);
    // The tag keeps its words while it fades
    this.cardFade.set(!!piece);
    if (!piece) return;
    this.card.replaceChildren(el('h2', '', TITLES[piece]), el('p', '', TEXTS[piece]),
      won.has(piece) ? el('p', 'done', undefined, icon('tick') as Element as HTMLElement, el('span', '', 'ui.roost.fitted')) : el('p', 'price', undefined, words('b', '', String(PRICES[piece])), mark()),
      ...(!won.has(piece) && !won.affords(piece) ? [el('p', 'poor', 'ui.roost.too_costly')] : []));
  }
}

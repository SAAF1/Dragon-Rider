import fonts from '../../assets/raw/fonts/SOURCES.json';
import music from '../../assets/raw/music/SOURCES.json';
import sounds from '../../assets/raw/sounds/SOURCES.json';
import { written, type CopyKey } from '../core/copy';
import more from './credits.json';
import { el, words } from './dom';
import { icon, type IconName } from './icons';
import { entry, openPanel } from './menus';

export interface Source { title: string; author: string; licence: string }

/** One line per author, with everything that is theirs, and each work once. */
export function byAuthor(sources: readonly Source[]): { author: string; licence: string; titles: string[] }[] {
  const lines = new Map<string, { author: string; licence: string; titles: string[] }>();
  for (const { title, author, licence } of sources) {
    const id = `${author}|${licence}`, line = lines.get(id) ?? { author, licence, titles: [] };
    lines.set(id, line);
    if (!line.titles.includes(title)) line.titles.push(title);
  }
  return [...lines.values()];
}

/** Everything in the game that others made. */
export const CREDITS: readonly { key: CopyKey; sign: IconName; sources: readonly Source[] }[] = [
  { key: 'ui.credits.music', sign: 'horn', sources: Object.values(music.files).flatMap((file) => file.sources) },
  { key: 'ui.credits.sounds', sign: 'wind', sources: sounds.sources },
  { key: 'ui.credits.scans', sign: 'diamond', sources: more.scans },
  { key: 'ui.credits.models', sign: 'egg', sources: more.models },
  { key: 'ui.credits.fonts', sign: 'letter', sources: Object.values(fonts.files) },
  { key: 'ui.credits.tools', sign: 'lantern', sources: more.tools },
];

/** File names of recordings and scans say little to a reader in full. */
const plain = (title: string): string => title.replace(/\.(wav|mp3|flac|ogg|aiff?)$/i, '').replaceAll('_', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

export function openCredits(root: HTMLElement): void {
  openPanel(root, 'credits', 'ui.credits.title', ({ dialog, body }) => {
    const list = el('div', 'scroll', undefined, el('p', 'thanks', 'ui.credits.thanks'), el('h3', '', 'ui.credits.sources'),
      ...CREDITS.map(({ key, sign, sources }) => {
        const part = el('section', '', undefined, el('h4', '', undefined, icon(sign) as Element as HTMLElement, ...(written(key) ? [el('span', '', key)] : [])),
          el('dl', '', undefined, ...byAuthor(sources).flatMap(({ author, licence, titles }) => [
            words('dt', '', author), el('dd', '', undefined, words('span', '', titles.map(sources === CREDITS[1]!.sources || sources === CREDITS[2]!.sources ? plain : String).join(', ')), words('small', '', licence)),
          ])));
        // So that arrow keys and the gamepad can go through a long list
        part.tabIndex = 0;
        return part;
      }));
    const close = entry('ui.settings.close', () => dialog.close());
    close.dataset.first = '';
    body.append(list, el('footer', '', undefined, close));
  });
}

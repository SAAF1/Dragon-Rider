import type { CopyKey } from '../core/copy';
import { MISSED, type Medal, type Run, type TrialId } from '../play/trials';
import { el } from './dom';

const MEDALS: Record<1 | 2 | 3, CopyKey> = { 1: 'trials.medal_1', 2: 'trials.medal_2', 3: 'trials.medal_3' };
const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

/** What came of a run. */
export interface Outcome { medal: Medal; time: number; marks: number; record: boolean }

/** The screen of a trial: what it is, how it goes, and what it won. */
export class TrialHud {
  private readonly gates = el('strong');
  private readonly time = el('strong');
  private readonly best = el('strong');
  private readonly bar = el('i');
  private readonly board = el('div', 'board', undefined,
    el('p', '', undefined, el('span', '', 'trials.gates_label'), this.gates), el('p', '', undefined, el('span', '', 'trials.time_label'), this.time),
    el('p', '', undefined, el('span', '', 'trials.best_label'), this.best), el('span', 'bar', undefined, this.bar));
  private readonly card = el('section', 'trial');
  private readonly node = el('div', 'trials', undefined, this.board, this.card);
  private gone = '';

  constructor(root: HTMLElement) {
    this.board.hidden = this.card.hidden = true;
    root.append(this.node);
  }

  clear(): void {
    this.board.hidden = this.card.hidden = true;
  }

  /** What is to be done, before it begins. */
  brief(id: TrialId): void {
    this.board.hidden = true;
    this.show('brief', el('h2', '', `trials.${id}_title`), el('p', '', `trials.${id}_brief`));
  }

  begin(best: number | undefined): void {
    this.card.hidden = true;
    this.board.hidden = false;
    this.gone = '';
    this.best.parentElement!.hidden = best === undefined;
    if (best !== undefined) this.best.textContent = clock(best);
  }

  run(run: Run): void {
    const { course } = run, gates = `${run.next} / ${course.gates.length}`;
    if (gates !== this.gone) this.gates.textContent = this.gone = gates;
    this.time.textContent = clock(run.time);
    // The bar runs out towards the next lower medal, and takes its colour
    const [gold, silver, bronze] = course.times, at = run.time <= gold ? 3 : run.time <= silver ? 2 : 1, [from, to] = at === 3 ? [0, gold] : at === 2 ? [gold, silver] : [silver, bronze];
    this.bar.className = `medal-${at}`;
    this.bar.style.width = `${(100 * Math.max(0, 1 - (run.time - from) / (to - from))).toFixed(1)}%`;
    this.board.classList.toggle('late', run.missed >= MISSED.most);
  }

  /** undefined: the run was lost. */
  result(outcome: Outcome | undefined): void {
    this.board.hidden = true;
    if (!outcome?.medal) return this.show('lost', el('p', '', 'trials.failed'));
    const { medal, time, marks, record } = outcome, taken = el('strong');
    taken.textContent = clock(time);
    const won = el('strong');
    won.textContent = `+${marks}`;
    this.show('won', el('i', `coin medal-${medal}`), el('h2', '', MEDALS[medal]), el('p', '', 'trials.passed'),
      el('p', 'figures', undefined, el('span', '', 'trials.time_label'), taken), ...(record ? [el('p', 'record', 'trials.new_best')] : []),
      ...(marks ? [el('p', 'figures', undefined, el('span', '', 'trials.marks_earned'), won)] : []));
  }

  private show(kind: string, ...inside: HTMLElement[]): void {
    this.card.className = `trial ${kind}`;
    this.card.replaceChildren(...inside);
    this.card.hidden = false;
  }
}

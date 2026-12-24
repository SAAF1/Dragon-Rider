import type { CopyKey } from '../core/copy';
import { MISSED, type Medal, type Run, type TrialId } from '../play/trials';
import { el, words } from './dom';
import { floor } from './floor';
import { Digits, Fade } from './hudParts';
import { icon } from './icons';

const MEDALS: Record<1 | 2 | 3, CopyKey> = { 1: 'trials.medal_1', 2: 'trials.medal_2', 3: 'trials.medal_3' };
const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
/** Seconds to read what a trial asks for. */
const BRIEF_FOR = 4.2;

/** What came of a run. */
export interface Outcome { medal: Medal; time: number; marks: number; record: boolean }

/** Minutes, seconds and tenths on wheels, so that a running clock never makes the page lay itself out. */
class Clock {
  private readonly minutes = new Digits(1);
  private readonly seconds = new Digits(2, true);
  private readonly tenths = new Digits(1);
  readonly node = el('b', 'clock', undefined, this.minutes.node, words('span', '', ':'), this.seconds.node, words('span', '', '.'), this.tenths.node);
  set(t: number): void {
    const tenths = Math.floor(t * 10);
    this.minutes.set(Math.floor(tenths / 600));
    this.seconds.set(Math.floor(tenths / 10) % 60);
    this.tenths.set(tenths % 10);
  }
}

/** The screen of a trial: what it asks for, how it goes, and what it won. */
export class TrialHud {
  private readonly past = new Digits(2);
  private readonly of = words('span', 'of', '');
  private readonly time = new Clock();
  private readonly best = new Clock();
  private readonly bestRow = el('p', '', undefined, el('span', 'name', 'trials.best_label'), this.best.node);
  private readonly bar = el('i');
  private readonly board = el('div', 'board', undefined,
    el('p', '', undefined, el('span', 'name', 'trials.gates_label'), el('b', '', undefined, this.past.node, this.of)),
    el('p', '', undefined, el('span', 'name', 'trials.time_label'), this.time.node), this.bestRow, el('span', 'candle', undefined, this.bar));
  private readonly boardFade = new Fade(this.board);
  private readonly told = el('section', 'brief');
  private readonly toldFade = new Fade(this.told);
  private readonly card = el('section', 'outcome');
  private readonly cardFade = new Fade(this.card);
  private readonly node = el('div', 'trials', undefined, this.board, this.told, this.card);
  private reading = 0;
  private medal = 0;
  private late = false;
  private burnt = -1;

  constructor(root: HTMLElement) {
    this.card.setAttribute('role', 'status');
    root.append(this.node);
    floor.follow('brief', (lit, dt) => {
      this.toldFade.set(lit);
      if (lit && (this.reading -= dt) <= 0) floor.ask('brief', false);
    });
  }

  clear(): void {
    this.boardFade.set(false);
    this.cardFade.set(false);
    floor.ask('brief', false);
  }

  /** What is to be done, before it begins. */
  brief(id: TrialId): void {
    this.clear();
    this.told.replaceChildren(el('h2', '', `trials.${id}_title`), el('p', '', `trials.${id}_brief`));
    this.reading = BRIEF_FOR;
    floor.ask('brief', true);
  }

  begin(best: number | undefined): void {
    this.clear();
    this.boardFade.set(true);
    this.bestRow.style.opacity = best === undefined ? '0' : '1';
    if (best !== undefined) this.best.set(best);
  }

  run(run: Run): void {
    const { course } = run, all = `/${course.gates.length}`;
    this.past.set(run.next);
    if (this.of.textContent !== all) this.of.textContent = all;
    this.time.set(run.time);
    // The line burns down towards the next lower medal, and has the colour of the one that can still be won
    const [gold, silver, bronze] = course.times, at = run.time <= gold ? 3 : run.time <= silver ? 2 : 1, [from, to] = at === 3 ? [0, gold] : at === 2 ? [gold, silver] : [silver, bronze];
    if (at !== this.medal) this.bar.className = `medal-${this.medal = at}`;
    const left = Math.round(300 * Math.max(0, 1 - (run.time - from) / (to - from))) / 300;
    if (left !== this.burnt) this.bar.style.transform = `scaleX(${this.burnt = left})`;
    const late = run.missed >= MISSED.most;
    if (late !== this.late) this.board.classList.toggle('late', this.late = late);
  }

  /** undefined: the run was lost. */
  result(outcome: Outcome | undefined): void {
    this.clear();
    if (!outcome?.medal) {
      this.card.className = 'outcome lost';
      this.card.replaceChildren(el('p', '', 'trials.failed'));
    } else {
      const { medal, time, marks, record } = outcome;
      this.card.className = 'outcome won';
      this.card.replaceChildren(el('i', `coin medal-${medal}`, undefined, icon('wing') as Element as HTMLElement), el('h2', '', MEDALS[medal]),
        el('p', 'figures', undefined, el('span', 'name', record ? 'trials.new_best' : 'trials.time_label'), words('b', '', clock(time))),
        ...(marks ? [el('p', 'figures', undefined, el('span', 'name', 'trials.marks_earned'), words('b', '', `+${marks}`), icon('mark') as Element as HTMLElement)] : []));
    }
    this.cardFade.set(true);
  }
}

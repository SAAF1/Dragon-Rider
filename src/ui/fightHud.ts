import * as THREE from 'three/webgpu';
import type { CopyKey } from '../core/copy';
import type { Fighter } from '../combat/fight';
import type { FightNotice, Skirmish } from '../combat/skirmish';
import { KEYS } from '../play/controls';
import { el, svg } from './dom';
import { floor } from './floor';
import { Fade, Meter, moveTo, Notices, nowhere, project, StormGauge, type Seen } from './hudParts';
import { Prompt } from './prompts';

const NOTICES: [keyof FightNotice, CopyKey, 'news' | 'danger'][] = [
  ['downed', 'combat.defeat_hint', 'news'], ['incoming', 'combat.incoming', 'danger'], ['staggered', 'combat.staggered', 'news'], ['cleared', 'combat.victory', 'news'], ['primed', 'hud.storm_charge_ready', 'news'],
];
const ALARM_FOR = 1.3;
const point = new THREE.Vector3();

/** What goes on a rival: a small diamond, brackets and its strength on the one Vael aims at, an arrow at the edge for those out of sight. */
class RivalMark {
  readonly node: HTMLElement;
  private readonly fade: Fade;
  private readonly dot = new Fade(svg('-10 -10 20 20', 'dot', { d: 'M-8 -6H8L0 8Z' }), true);
  private readonly arrow = new Fade(svg('-10 -10 20 20', 'pointer', { d: 'M0 -8L6 5L0 2L-6 5Z' }));
  private readonly angry = new Fade(svg('-20 -20 40 40', 'angry', { d: 'M-15 -11H15L0 15Z' }));
  private readonly aim: Fade;
  private readonly lock = new Fade(svg('-50 -50 100 100', 'lock', { d: 'M-34 -20V-34H-20M20 -34H34V-20M34 20V34H20M-20 34H-34V20' }));
  private readonly strength = new Meter('foe', 'combat.enemy_crimson_drake');
  private turned = 9;
  readonly seen: Seen = nowhere();

  constructor() {
    this.aim = new Fade(el('div', 'aim', undefined, svg('-50 -50 100 100', 'reticle', { d: 'M0 -16A16 16 0 1 1 0 16A16 16 0 1 1 0 -16ZM-4 0H4M0 -4V4' }) as Element as HTMLElement, this.strength.node));
    this.node = el('div', 'rival', undefined, ...[this.dot, this.arrow, this.angry, this.lock, this.aim].map(({ node }) => node as HTMLElement));
    this.fade = new Fade(this.node);
  }

  show(rival: Fighter | undefined, target: boolean, locked: boolean, camera: THREE.PerspectiveCamera): void {
    this.fade.set(!!rival);
    if (!rival) return;
    const { x, y, z } = rival.state.position, { seen } = this, plan = rival.mind!.plan;
    project(point.set(x, y + (target ? 0.5 : 4.5), z), camera, seen);
    moveTo(this.node, seen.x, seen.y);
    if (seen.outside && Math.abs(seen.turn - this.turned) > 0.02) (this.arrow.node.style as CSSStyleDeclaration).transform = `rotate(${(this.turned = seen.turn).toFixed(2)}rad)`;
    this.arrow.set(seen.outside);
    this.dot.set(!seen.outside && !target);
    this.aim.set(!seen.outside && target);
    this.lock.set(!seen.outside && target && locked);
    this.angry.set(plan === 'warn' || plan === 'breathe' || plan === 'raze');
    this.strength.set(rival.vigour);
  }
}

/** Shown while wild dragons are about. It stays away from the middle, where Vael is, and is gone when the sky is calm. */
export class FightHud {
  private readonly marks: RivalMark[] = [];
  private readonly field = el('div', 'rivals');
  private readonly notices = new Notices();
  private readonly health = new Meter('health', 'hud.health_label', 'heart');
  private readonly breath = new Meter('breath', 'ui.controls.breath', 'flame');
  private readonly storm = new StormGauge();
  private readonly vitals = el('div', 'vitals', undefined, this.storm.node, this.health.node, this.breath.node);
  private readonly prompt = new Prompt();
  private readonly node = el('div', 'fight', undefined, this.field, this.notices.node, this.vitals, this.prompt.node);
  private readonly near = new Fade(this.vitals);
  private readonly whole = new Fade(this.node);
  /** Things about fighting that the player has done, so they need no prompt. */
  private alarmed = 0;
  /** Where the rivals are on the screen, for whatever has to step aside for them. */
  readonly seen: Seen[] = [];
  private readonly known = { breath: false, gust: false };

  /** teaches: asks for the keys of a fight until they have been used. The story has lessons of its own. */
  constructor(root: HTMLElement, private readonly teaches = true) {
    this.storm.node.style.opacity = '0';
    root.append(this.node);
  }

  dispose(): void {
    floor.clear();
    this.prompt.dispose();
    this.node.remove();
  }

  /** The storm's charge is shown once Vael can hold one. */
  show(skirmish: Skirmish | undefined, camera: THREE.PerspectiveCamera, dt = 1 / 60): void {
    const fight = skirmish?.fight, storm = fight?.storm;
    const on = !!fight && (skirmish!.hunted || skirmish!.notice.cleared || skirmish!.notice.downed || storm!.charge > 0.02 || storm!.drinking);
    this.whole.set(on);
    this.seen.length = 0;
    if (!on) {
      for (const line of ['danger', 'fight', 'drill'] as const) floor.ask(line, false);
      return;
    }
    const { hunted, notice } = skirmish!, { vael } = fight;
    this.health.set(vael.vigour, 0.3);
    this.breath.set(vael.breath);
    this.storm.node.style.opacity = storm!.awake ? '1' : '0';
    this.storm.set(storm!.charge);
    this.near.set(hunted || storm!.charge > 0.02 || storm!.drinking);
    const next = NOTICES.find(([kind]) => notice[kind]);
    const alarm = next?.[2] === 'danger';
    this.alarmed = alarm ? this.alarmed + dt : 0;
    // The words of an alarm are read in a moment. After that the floor is free for what to do about it
    const danger = floor.ask('danger', alarm && this.alarmed < ALARM_FOR), news = floor.ask('fight', !!next && !alarm);
    this.notices.show(next && (alarm || news) ? next[1] : undefined, next?.[2], alarm ? danger : news);
    this.known.breath ||= vael.breath < 0.8;
    this.known.gust ||= vael.state.spinSide !== 0;
    if (!hunted || !this.teaches) this.prompt.show();
    else if (notice.incoming && !this.known.gust) this.prompt.show('tutorial.gust', KEYS.gust);
    else if (!this.known.breath && fight.target) this.prompt.show('tutorial.breath', KEYS.breath);
    else this.prompt.show();
    this.prompt.tick(dt, floor.ask('drill', this.prompt.wanted));
    let i = 0;
    for (const rival of fight.rivals) {
      if (rival.vigour <= 0) continue;
      if (i === this.marks.length) this.field.append(this.marks[this.marks.push(new RivalMark()) - 1]!.node);
      this.seen.push(this.marks[i]!.seen);
      this.marks[i++]!.show(rival, rival === fight.target, rival === fight.target && fight.locked, camera);
    }
    for (; i < this.marks.length; i++) this.marks[i]!.show(undefined, false, false, camera);
  }
}

import * as THREE from 'three/webgpu';
import type { CopyKey } from '../core/copy';
import type { FightNotice, Skirmish } from '../combat/skirmish';
import { STORM } from '../combat/storm';
import { el } from './dom';

const NOTICES: [keyof FightNotice, CopyKey][] = [['downed', 'combat.defeat_hint'], ['incoming', 'combat.incoming'], ['staggered', 'combat.staggered'], ['cleared', 'combat.victory'], ['primed', 'hud.storm_charge_ready']];
const point = new THREE.Vector3();

/** Shown while wild dragons are about: a mark on each, how Vael holds out, and one line of warning. */
export class FightHud {
  private readonly marks = el('div', 'rivals');
  private readonly line = el('p', 'alarm');
  private readonly vigour = el('i');
  private readonly breath = el('i');
  private readonly charge = el('i');
  private readonly storm = el('p', 'storm', undefined, el('span', '', 'hud.storm_gauge_label'), el('span', 'bar storm', undefined, this.charge));
  private readonly bars = el('div', 'bars', undefined,
    el('p', '', undefined, el('span', '', 'hud.health_label'), el('span', 'bar', undefined, this.vigour)),
    el('p', '', undefined, el('span', '', 'ui.controls.breath'), el('span', 'bar fire', undefined, this.breath)), this.storm);
  private readonly node = el('div', 'fight', undefined, this.marks, this.line, this.bars);
  private readonly texts = new Map(NOTICES.map(([kind, key]) => [kind, el('span', kind, key)]));
  private shown?: keyof FightNotice | undefined;

  constructor(root: HTMLElement) {
    this.line.setAttribute('role', 'status');
    root.append(this.node);
  }

  dispose(): void {
    this.node.remove();
  }

  show(skirmish: Skirmish | undefined, camera: THREE.PerspectiveCamera): void {
    if (!skirmish) return void (this.node.hidden = true);
    const { fight, hunted, notice } = skirmish;
    const on = !!fight && (hunted || notice.cleared || notice.downed || fight.storm.charge > 0.02 || fight.storm.drinking);
    this.node.hidden = !on;
    if (!on) return;
    this.vigour.style.width = `${(fight.vael.vigour * 100).toFixed(0)}%`;
    this.vigour.className = fight.vael.vigour < 0.3 ? 'low' : '';
    this.breath.style.width = `${(fight.vael.breath * 100).toFixed(0)}%`;
    const { storm } = fight;
    this.storm.hidden = !storm.awake;
    this.charge.style.width = `${(storm.charge * 100).toFixed(0)}%`;
    this.charge.className = storm.drinking ? 'drinks' : storm.charge >= STORM.begins * 2 ? 'ready' : '';
    const next = NOTICES.find(([kind]) => notice[kind])?.[0];
    if (next !== this.shown) this.line.replaceChildren(...(next ? [this.texts.get(next)!] : []));
    this.shown = next;
    const rivals = fight.rivals.filter((r) => r.vigour > 0);
    while (this.marks.children.length < rivals.length) this.marks.append(el('div', 'rival', undefined, el('i'), el('b')));
    for (let i = 0; i < this.marks.children.length; i++) {
      const node = this.marks.children[i] as HTMLElement, r = rivals[i];
      node.hidden = !r;
      if (!r) continue;
      const { x: px, y: py, z: pz } = r.state.position;
      point.set(px, py + 7.5 * (r.bulk ?? 1), pz).applyMatrix4(camera.matrixWorldInverse);
      const behind = point.z > -0.1;
      point.applyMatrix4(camera.projectionMatrix);
      let { x, y } = point;
      if (behind) { x = -x; y = -1; }
      const reach = Math.max(Math.abs(x) / 0.94, Math.abs(y) / 0.86), outside = behind || reach > 1;
      if (outside && reach > 0) { x /= reach; y /= reach; }
      const angry = r.mind!.plan === 'warn' || r.mind!.plan === 'breathe' || r.mind!.plan === 'raze';
      node.className = `rival${outside ? ' edge' : ''}${angry ? ' angry' : ''}${r === fight.target ? ' target' : ''}${r === fight.target && fight.locked ? ' locked' : ''}`;
      node.style.left = `${((x + 1) * 50).toFixed(2)}vw`;
      node.style.top = `${((1 - y) * 50).toFixed(2)}vh`;
      node.style.setProperty('--left', `${(r.vigour * 100).toFixed(0)}%`);
      node.style.setProperty('--turn', `${Math.atan2(x, y).toFixed(2)}rad`);
    }
  }
}

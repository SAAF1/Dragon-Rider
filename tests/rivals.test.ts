import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { beforeAll, describe, expect, it } from 'vitest';
import { ACTS, lengthOf } from '../src/dragon/acts';
import { Gaze } from '../src/dragon/eye';
import { FlyingBody, steadyMotion, type Turns } from '../src/dragon/flight';

const names = (doc: Document) => doc.getRoot().listSkins()[0]!.listJoints().map((j) => j.getName()).sort();

describe.each([['ignis_maw', 70_000], ['crimson_drake', 60_000], ['cinder_blood', 60_000]] as const)('%s', (name, most) => {
  let doc: Document, vael: Document;
  const parts = (level: number) => doc.getRoot().listNodes().find((n) => n.getName() === `${name}_LOD${level}`)!.getMesh()!.listPrimitives();
  const triangles = (level: number) => parts(level).reduce((sum, p) => sum + p.getIndices()!.getCount() / 3, 0);
  beforeAll(async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    [doc, vael] = await Promise.all([io.read(`assets/processed/${name}.glb`), io.read('assets/processed/vael.glb')]);
  });
  it('has the same bones and sockets as Vael', () => {
    expect(names(doc)).toEqual(names(vael));
    const sockets = (d: Document) => d.getRoot().listNodes().map((n) => n.getName()).filter((n) => n.startsWith('socket_')).sort();
    expect(sockets(doc)).toEqual(sockets(vael));
  });
  it('keeps to its triangles at each level of detail', () => {
    expect(triangles(0)).toBeLessThanOrEqual(most);
    expect(triangles(1)).toBeLessThan(triangles(0) / 2);
    expect(triangles(2)).toBeLessThan(8_000);
  });
  it('has sound numbers in every part', () => {
    for (const level of [0, 1, 2]) for (const part of parts(level)) for (const kind of ['POSITION', 'NORMAL', 'TEXCOORD_0', 'WEIGHTS_0']) {
      const numbers = Array.from(part.getAttribute(kind)!.getArray()!);
      expect(numbers.every(Number.isFinite), `${kind} at level ${level}`).toBe(true);
    }
  });
  it('has a lower jaw that the jaw bone moves, and lids for both eyes', () => {
    const joints = doc.getRoot().listNodes().find((n) => n.getName() === `${name}_LOD0`)!.getSkin()!.listJoints().map((j) => j.getName());
    const pull: Record<string, number> = {};
    for (const part of parts(0)) {
      const [which, weight] = [part.getAttribute('JOINTS_0')!, part.getAttribute('WEIGHTS_0')!];
      for (let v = 0; v < which.getCount(); v++) which.getElement(v, []).forEach((j, i) => { if (weight.getElement(v, [])[i]! > 0.9) pull[joints[j]!] = (pull[joints[j]!] ?? 0) + 1; });
    }
    expect(pull.jaw).toBeGreaterThan(400);
    expect(pull.eyelid_L).toBeGreaterThan(50);
    expect(pull.eyelid_R).toBe(pull.eyelid_L);
  });
});

describe('a heavy body', () => {
  const fly = (body: FlyingBody, seconds: number, each?: (turns: Turns, t: number) => void, more = {}) => {
    let turns: Turns = {};
    for (let t = 0; t < seconds; t += 1 / 60) {
      turns = body.update({ ...steadyMotion(), time: t, ...more }, 1 / 60);
      each?.(turns, t);
    }
    return turns;
  };
  const heavy = () => new FlyingBody({ weight: 1.75, gape: 43 });

  it('takes longer over a move, and its head turns before its tail', () => {
    const last = (body: FlyingBody) => {
      body.act('bellow');
      let end = 0;
      fly(body, 6, (_, t) => { if (body.busy) end = t; });
      return end;
    };
    expect(last(heavy())).toBeCloseTo(lengthOf('bellow') * 1.75, 1);
    expect(last(new FlyingBody())).toBeCloseTo(lengthOf('bellow'), 1);
    const when: Record<string, number> = {}, body = heavy();
    const full = fly(heavy(), 8, undefined, { turnRate: 40, wishRoll: 1 });
    fly(body, 0.5);
    fly(body, 8, (turns, t) => { for (const b of ['head', 'tail_08']) if (Math.abs(turns[b]![1]) > Math.abs(full[b]![1]) * 0.7) when[b] ??= t; }, { turnRate: 40, wishRoll: 1 });
    expect(when.head).toBeLessThan(when.tail_08!);
  });
  it('rakes its breath from one side to the other with an open mouth', () => {
    const body = heavy(), side: number[] = [], jaw: number[] = [];
    fly(body, 1);
    body.act('sweep_left');
    fly(body, lengthOf('sweep_left') * 1.75, (turns) => { side.push(turns.head![1]); jaw.push(turns.jaw![0]); });
    expect(Math.max(...side)).toBeGreaterThan(10);
    expect(Math.min(...side)).toBeLessThan(-8);
    expect(side.indexOf(Math.max(...side))).toBeLessThan(side.indexOf(Math.min(...side)));
    expect(Math.max(...jaw)).toBeGreaterThan(35);
  });
  it('never jumps, whatever it is told', () => {
    const body = heavy(), before: Record<string, number[]> = {};
    let worst = 0;
    fly(body, 12, (turns, t) => {
      const beat = Math.round(t * 60);
      if (beat === 60) body.act('slam');
      if (beat === 130) body.act('sweep_right');
      if (beat === 200) body.hit(0.6, 0.3, -0.7, 1);
      if (beat === 300) body.mood.tired = 1;
      if (beat === 480) { body.mood.tired = 0; body.mood.calm = 1; }
      for (const [name, turn] of Object.entries(turns)) {
        turn.forEach((v, i) => { if (before[name]) worst = Math.max(worst, Math.abs(v - before[name]![i]!)); });
        before[name] = [...turn];
      }
    });
    expect(worst).toBeLessThan(9); // degrees in a sixtieth of a second
  });
  it('hangs its wings and head when it is tired', () => {
    const fresh = fly(heavy(), 5), worn = heavy();
    worn.mood.tired = 1;
    const tired = fly(worn, 8);
    expect(tired.jaw![0]).toBeGreaterThan(fresh.jaw![0] + 5);
    expect(tired.neck_01![0]).toBeGreaterThan(fresh.neck_01![0] + 4);
  });
  it('has moves that end where they began', () => {
    for (const act of Object.keys(ACTS) as (keyof typeof ACTS)[]) {
      const body = heavy(), rest = { ...fly(heavy(), 9) };
      fly(body, 1);
      body.act(act);
      const after = fly(body, 9);
      for (const bone of ['jaw', 'head', 'neck_02']) expect(Math.abs(after[bone]![0] - rest[bone]![0]), `${act} ${bone}`).toBeLessThan(1.5);
    }
  });
});

describe('eyes', () => {
  it('narrow in the sun, widen in the dark, and blink', () => {
    const gaze = new Gaze();
    const pupil = (light: number) => { gaze.light = light; for (let i = 0; i < 600; i++) gaze.update(1 / 60); return gaze.sight.pupil; };
    expect(pupil(1)).toBeLessThan(0.1);
    expect(pupil(0)).toBeGreaterThan(0.7);
    let shut = 0, blinks = 0, was = false;
    for (let i = 0; i < 3600; i++) {
      gaze.update(1 / 60);
      const now = gaze.lids > 0.6;
      if (now) shut++;
      if (now && !was) blinks++;
      was = now;
    }
    expect(blinks).toBeGreaterThan(4);
    expect(shut / 3600).toBeLessThan(0.12);
  });
});

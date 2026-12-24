import { describe, expect, it } from 'vitest';
import copy from '../content/copy.json';
import direction from '../content/direction.json';
import { SCENES } from '../src/story/session';
import { addressed, Barker, BARKS, KEY, lines, parseId, readAnswer, stage, Talk, timing, type Cue, type Directed } from '../src/story/talk';
import { faults } from './talkFaults';

const { barks, ...talks } = copy.dialogue;
const TABLE = { x: { '02_kael': 'Second?', '01_halvard': 'First, Kael.', '01b_kael': '', '01a_vael': '', '03_halvard': 'Third.' } };
const DIRECTED = { x: { _scene: { wants: 'peace' }, '02a_vael': { does: 'huffs and turns away', after: 1.5 }, '03_halvard': { mood: 'angry', voice: 'whisper', overlap: true } } } as unknown as Directed;
const keys = lines('x', 0, 9, TABLE, DIRECTED);
const cues = (cast?: string[]) => stage(keys, cast && new Set(cast), TABLE, DIRECTED);

describe('the lines in content/copy.json and content/direction.json', () => {
  it('have good keys, known speakers and lengths, and directions that the engine knows', () => {
    expect(faults(talks, direction as unknown as Directed)).toEqual([]);
    expect(faults(barks, {})).toEqual([]);
  });
  it('show the face of whoever speaks where it carries the story, at most twice in a scene', () => {
    for (const [scene, ids] of Object.entries(KEY)) {
      expect(ids.length, scene).toBeLessThanOrEqual(2);
      const played = stage(lines(scene), undefined, talks, {});
      for (const id of ids) {
        const cue = played.find((c) => c.key.endsWith(`.${id}`));
        expect(cue, `${scene}.${id}`).toMatchObject({ shot: 'face', opening: false });
        expect(cue!.on, `${scene}.${id}`).toBe(cue!.who);
      }
    }
  });
  it('are all spoken in Acts I and II, in order', () => {
    for (const [id, scene] of Object.entries(SCENES)) {
      if (!/^a[12]_/.test(id)) continue;
      const said = scene.steps.flatMap((s) => s.say ?? []);
      expect(said, id).toEqual(lines(id));
    }
  });
  it('are all spoken once in Acts III and IV, where some wait inside a trial or a flight', () => {
    const files = import.meta.glob('../src/story/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const asked = Object.values(files).flatMap((text) => [...text.matchAll(/lines\('(a[34]_\w+)', (\d+)(?:, (\d+))?\)/g)]).flatMap(([, id, from, to]) => lines(id!, Number(from), to ? Number(to) : undefined));
    expect([...asked].sort()).toEqual(Object.keys(SCENES).filter((id) => /^a[34]_/.test(id)).flatMap((id) => lines(id)).sort());
  });
  it('are all directed', () => {
    for (const [scene, said] of Object.entries(talks)) expect(Object.keys((direction as Record<string, object>)[scene] ?? {}), scene).toEqual(expect.arrayContaining(Object.keys(said)));
  });
  it('would be found out if they were wrong', () => {
    const bad = faults({ a: { '1_kael': 'x', '01_nobody': 'x', '02_kael': 'x'.repeat(91) } }, { a: { '02_kael': { mood: 'sad', loud: 1, before: -1 }, '07_kael': {} }, b: {} } as unknown as Directed);
    expect(bad).toHaveLength(8);
  });
});

describe('a talk as data', () => {
  it('sorts by number, then letter, and lets silent beats in from the directions', () => {
    expect(keys.map((k) => k.slice('dialogue.x.'.length))).toEqual(['01_halvard', '01a_vael', '01b_kael', '02_kael', '02a_vael', '03_halvard']);
    expect(lines('x', 2, 2, TABLE, DIRECTED)).toHaveLength(2);
    expect(parseId('12c_astrid')).toEqual({ number: 12, order: 1203, short: '12c', who: 'astrid' });
  });
  it('works out who speaks to whom', () => {
    const [first, , , second] = cues();
    expect(first!.to).toBe('kael');
    expect(second!.to).toBe('halvard');
    expect(addressed('Kael — your rigging stays sharp.')).toBe('kael');
    expect(addressed('You have a bond, Kael of Skarhold.')).toBe('kael');
    expect(addressed('Lead the way, Astrid — Vael loves a race!')).toBe('astrid');
    expect(addressed('Halvard says every wild egg belongs to the Ring.')).toBeUndefined();
  });
  it('gives an empty line and an answer of Vael their time', () => {
    const all = cues();
    expect(all[2]).toMatchObject({ text: '', seconds: 0 });
    expect(all[2]!.after).toBeGreaterThan(0.8);
    expect(all[4]).toMatchObject({ answer: 'turn_away', after: 1.5, shot: 'vael' });
    expect(readAnswer('lowers the head beside Kael')).toBe('lower_head');
    expect(readAnswer('a soft chirp')).toBe('chirp');
  });
  it('loses no line and nothing that is done with it, however fast the player goes on', () => {
    for (const go of ['next', 'skim'] as const) {
      const talk = new Talk(), begun: string[] = [];
      talk.play(cues());
      for (let i = 0; i < 400 && talk.speaking; i++) {
        talk[go]();
        // What performance.ts looks for on every step
        if (talk.part !== 'before' && talk.cue && begun.at(-1) !== talk.cue.id) begun.push(talk.cue.id);
        talk.update(1 / 60);
      }
      expect(begun, go).toEqual(cues().map((c) => c.id));
      expect(talk.speaking).toBe(false);
    }
  });
  it('waits for Vael when Vael is asked something', () => {
    const [cue] = stage(['dialogue.y.01_kael'], new Set(['kael', 'vael']), { y: { '01_kael': 'Ready?' } }, {});
    expect(cue!.to).toBe('vael');
    expect(cue!.answer).toBeDefined();
    expect(cue!.after).toBeGreaterThan(1);
  });
  it('takes longer over long lines and low voices', () => {
    expect(timing('No.').seconds).toBeLessThan(1.6);
    expect(timing('x'.repeat(90)).seconds).toBeGreaterThan(5);
    expect(timing('x'.repeat(60), 'whisper').seconds).toBeGreaterThan(timing('x'.repeat(60), 'call').seconds);
  });
  it('changes the picture: never three lines in a row of the same face at the same distance', () => {
    for (const id of Object.keys(talks)) {
      const seen = stage(lines(id), new Set(['kael', 'vael', ...lines(id).map((k) => k.slice(k.lastIndexOf('_') + 1))])).map((c) => `${c.on} ${c.shot}`);
      for (let i = 2; i < seen.length; i++) expect(new Set(seen.slice(i - 2, i + 1)).size, `${id} ${i}`).toBeGreaterThan(1);
    }
  });
});

describe('playing a talk', () => {
  const play = (list: readonly Cue[]) => {
    const talk = new Talk(), log: { id: string; from: number; to: number }[] = [];
    talk.play(list);
    let t = 0;
    for (; talk.speaking && t < 60; t += 0.05) {
      const { line } = talk;
      if (line && log.at(-1)?.id !== line.id) log.push({ id: line.id, from: t, to: t });
      if (line) log.at(-1)!.to = t;
      expect(talk.loud).toBeLessThanOrEqual(1);
      talk.update(0.05);
    }
    return { log, t };
  };
  it('leaves a small gap between lines, a silence for silences, and cuts in where asked', () => {
    const { log } = play(cues());
    expect(log.map((l) => l.id)).toEqual(['01', '02', '03']);
    expect(log[1]!.from - log[0]!.to).toBeGreaterThan(2);
    const [a, b] = stage(['dialogue.x.01_halvard', 'dialogue.x.02_kael'], undefined, TABLE, { x: { '02_kael': { overlap: true } } });
    const cut = play([a!, b!]).log;
    expect(cut[1]!.from - cut[0]!.to).toBeLessThan(0.11);
    expect(cut[0]!.to - cut[0]!.from).toBeLessThan(a!.seconds);
  });
  it('goes on early, one line at a time', () => {
    const talk = new Talk();
    talk.play(cues());
    talk.update(0.7);
    expect(talk.line?.id).toBe('01');
    talk.next();
    expect(talk.left).toBe(5);
    // Once to begin each line, and once to end it
    for (let i = 0; i < 10; i++) talk.next();
    expect(talk.speaking).toBe(false);
  });
  it('lets a new talk cut the present line short only when it is meant to', () => {
    for (const cuts of [false, true]) {
      const talk = new Talk(), [first, , , second] = cues();
      talk.play([first!]);
      talk.update(0.7);
      talk.play([{ ...second!, overlap: cuts, before: 0 }]);
      talk.update(0.05);
      expect(talk.line?.id).toBe(cuts ? '02' : '01');
    }
  });
  it('holds while somebody has not finished', () => {
    const talk = new Talk();
    talk.play(cues().slice(1, 2));
    for (let t = 0; t < 8; t += 0.05) talk.update(0.05, true);
    expect(talk.speaking).toBe(true);
    talk.update(0.05);
    expect(talk.speaking).toBe(false);
  });
});

describe('barks', () => {
  it('never repeat, leave room, and keep quiet while people speak', () => {
    const barker = new Barker(BARKS);
    const said = Array.from({ length: 30 }, () => { barker.update(20); return barker.pick('kael_hit', false); });
    expect(said.every(Boolean)).toBe(true);
    for (let i = 1; i < said.length; i++) expect(said[i]).not.toBe(said[i - 1]);
    expect(barker.pick('vael_hurt', false)).toBeUndefined();
    barker.update(20);
    expect(barker.pick('vael_hurt', true)).toBeUndefined();
    expect(barker.pick('nothing_of_the_kind', false)).toBeUndefined();
  });
});

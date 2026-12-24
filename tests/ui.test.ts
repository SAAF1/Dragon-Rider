import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import copy from '../content/copy.json';
import { lookup } from '../src/core/copy';
import { parseSettings } from '../src/core/settings';
import { bindKeys, changedKeys, FOOT_KEYS, KEYS, rebind, STEER_KEYS } from '../src/play/controls';
import { byAuthor, CREDITS } from '../src/ui/credits';
import { zoneAt } from '../src/ui/flightScreens';
import { nowhere, project, view } from '../src/ui/hudParts';
import { Floor } from '../src/ui/floor';
import { nextBox, type Box } from '../src/ui/menus';
import { hasRoost, journalText, roostOf, sceneIndex } from '../src/ui/roostState';
import { ACTS, SCENES } from '../src/story/session';

describe('changing keys', () => {
  afterEach(() => bindKeys({}));
  /** No key does two things at once. */
  const single = () => {
    for (const side of [Object.values(KEYS), Object.values(FOOT_KEYS)]) {
      const all = side.flat() as string[];
      expect(new Set(all).size).toBe(all.length);
    }
  };

  it('gives an action a new key, and keeps lists that prompts hold on to', () => {
    const { beat } = KEYS;
    rebind('air.beat', 'KeyX');
    expect(beat).toEqual(['KeyX']);
    expect(KEYS.beat).toBe(beat);
    expect(FOOT_KEYS.jump).toEqual(['Space']);
    expect(changedKeys()).toEqual({ 'air.beat': ['KeyX'] });
    single();
  });
  it('swaps with whatever had the key', () => {
    rebind('air.beat', 'KeyQ');
    expect(KEYS.beat).toEqual(['KeyQ']);
    expect(KEYS.gust).toEqual(['Space']);
    single();
  });
  it('steers on foot and in the air alike', () => {
    rebind('air.up', 'KeyI');
    expect(FOOT_KEYS.up).toEqual(['KeyI', 'ArrowUp']);
    expect(STEER_KEYS[0]).toBe('KeyI');
    rebind('air.left', 'Space');
    expect(KEYS.beat).toEqual(['KeyA']);
    expect(FOOT_KEYS.jump).toEqual(['KeyA']);
    single();
  });
  it('changes nothing if a key would end up doing two things', () => {
    rebind('foot.jump', 'KeyW'); // W would go to climbing, and Space to climbing and wingbeats alike
    expect(changedKeys()).toEqual({});
    rebind('air.beat', 'Escape');
    expect(changedKeys()).toEqual({});
  });
  it('comes back from the save as it was', () => {
    rebind('foot.use', 'KeyG');
    const { keys } = parseSettings(JSON.stringify({ keys: changedKeys() }));
    bindKeys({});
    bindKeys(keys);
    expect(FOOT_KEYS.use).toEqual(['KeyG']);
  });
  it('keeps the mouse within reason', () => {
    expect(parseSettings('{"sensitivity":2.2}').sensitivity).toBe(2.2);
    for (const wrong of ['0', '40', '"fast"', 'null']) expect(parseSettings(`{"sensitivity":${wrong}}`).sensitivity).toBe(1);
  });
  it('ignores damaged saves', () => {
    expect(parseSettings('{"keys":{"air.beat":[],"air.gust":"KeyX","air.lock":[3]},"textSize":9,"calm":"yes"}')).toEqual(parseSettings(null));
  });
});

describe('moving through a menu', () => {
  const box = (left: number, top: number, width = 100, height = 20): Box => ({ left, top, right: left + width, bottom: top + height });
  it('goes down a list one by one, however wide its lines are', () => {
    const list = [box(0, 0, 300), box(0, 30, 80), box(0, 60, 200)];
    expect(nextBox(list[0]!, list, 'down')).toBe(1);
    expect(nextBox(list[1]!, list, 'down')).toBe(2);
    expect(nextBox(list[2]!, list, 'down')).toBe(-1);
  });
  it('prefers what lies straight ahead', () => {
    const from = box(0, 100), all = [box(200, 40), box(260, 100)];
    expect(nextBox(from, all, 'right')).toBe(1);
  });
});

describe('one thing to read at a time', () => {
  it('gives the floor to what matters most, after a breath', () => {
    const floor = new Floor();
    floor.ask('mission', true);
    floor.settle(0.1);
    expect(floor.has('mission')).toBe(true);
    floor.ask('speech', true);
    floor.settle(0.1);
    expect([floor.has('mission'), floor.has('speech')]).toEqual([false, false]);
    floor.settle(0.4);
    expect(floor.has('speech')).toBe(true);
    floor.ask('speech', false);
    floor.settle(0.1);
    floor.settle(0.4);
    expect(floor.has('mission')).toBe(true);
  });
  it('lets danger speak at once, but not over people', () => {
    const floor = new Floor();
    floor.ask('prompt', true);
    floor.settle(0.1);
    floor.ask('danger', true);
    floor.settle(0.1);
    expect(floor.has('danger')).toBe(true);
    floor.ask('speech', true);
    floor.settle(0.5);
    floor.settle(0.5);
    expect([floor.has('danger'), floor.has('speech')]).toEqual([false, true]);
  });
});

describe('marks in the world', () => {
  const camera = new PerspectiveCamera(60, 16 / 9, 0.3, 1000);
  camera.updateMatrixWorld();
  const at = (x: number, y: number, z: number) => project(new Vector3(x, y, z), camera, nowhere());
  it('stand on what they mark', () => {
    const seen = at(0, 0, -50);
    expect([seen.x, seen.y, seen.outside, seen.away]).toEqual([view.width / 2, view.height / 2, false, 50]);
  });
  it('wait at the edge on the side to turn to', () => {
    for (const z of [-5, 0, 50]) {
      expect(at(80, 0, z)).toMatchObject({ outside: true });
      expect(at(80, 0, z).x).toBeGreaterThan(view.width * 0.9);
      expect(at(-80, 0, z).x).toBeLessThan(view.width * 0.1);
    }
  });
  it('never cover the speech when the goal is behind', () => {
    for (const [x, y] of [[0, 0], [3, -40], [-3, 40]] as const) expect(at(x, y, 60).y).toBeLessThan(view.height * 0.7);
  });
});

describe('the roost', () => {
  it('knows every scene of the story, in order', () => {
    const ids = Object.keys(copy.story.objectives);
    expect(ids.map(sceneIndex)).toEqual(ids.map((_, i) => i));
    for (const id of Object.keys(SCENES)) expect(sceneIndex(id), id).toBeGreaterThanOrEqual(0);
  });
  it('opens once Vael has hatched', () => {
    expect([undefined, 'a1_hatch', 'a2_tithe', 'a3_ascent'].map(hasRoost)).toEqual([false, false, true, true]);
    expect(roostOf({ scene: 'a2_tithe' }).tier).toBe(0);
    expect(roostOf({ scene: 'a2_raid' }).tier).toBe(1);
  });
  it('knows what was won and bought', () => {
    const { marks, gear, tier } = roostOf({ scene: 'a3_armory', medals: { rings: 3, dive: 2 }, gear: ['saddle'] });
    expect([marks, tier, gear.saddle.state, gear.fin.state, gear.winch.state]).toEqual([3, 2, 'fitted', 'open', 'costly']);
    expect(roostOf({ scene: 'a2_raid' }).gear.fin.state).toBe('locked');
  });
  it('has a title and a text for every entry of the field log', () => {
    const { journal } = roostOf({ scene: 'a4_open_sky' });
    expect(new Set(journal).size).toBe(journal.length);
    for (const id of journal) {
      expect(lookup(copy, `codex.titles.${id}`), id).toBeTruthy();
      expect(lookup(copy, journalText(id)), id).toBeTruthy();
    }
  });
});

describe('screens', () => {
  it('draws the name of the game that the copy gives', () => expect(copy.ui.title_screen.game_title).toBe('DRAGONSKY'));
  it('names a source and a licence for everything in the credits', () => {
    for (const { key, sources } of CREDITS) {
      expect(sources.length, key).toBeGreaterThan(0);
      for (const { title, author, licence } of sources) expect(title && author && licence, `${key}: ${title}`).toBeTruthy();
    }
    expect(byAuthor([{ title: 'a', author: 'x', licence: 'l' }, { title: 'b', author: 'x', licence: 'l' }, { title: 'a', author: 'x', licence: 'l' }])).toEqual([{ author: 'x', licence: 'l', titles: ['a', 'b'] }]);
  });
  it('knows the reaches', () => {
    expect(zoneAt({ x: 900, y: 1000, z: -200 })).toBe('arches');
    expect(zoneAt({ x: 0, y: 2900, z: 0 })).toBeUndefined();
  });
  it('lists the acts that are built', () => expect(ACTS.map((a) => a.id)).toEqual(['a1', 'a2', 'a3', 'a4']));
});

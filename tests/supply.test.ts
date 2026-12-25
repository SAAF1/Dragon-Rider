import { describe, expect, it, vi } from 'vitest';
import { bySlices, RUSH } from '../src/core/slices';
import { neededFor, OPEN_SKY, Supply } from '../src/play/supply';
import { SCENES } from '../src/story/session';

/** Loads that end when the test says so. */
function shelf(names: string[]) {
  const begun: string[] = [], ends = new Map<string, { go(): void; fail(e: Error): void }>();
  const supply = new Supply(names.map((name) => ({ name, megabytes: 10, fetch: () => new Promise<void>((go, fail) => { begun.push(name); ends.set(name, { go, fail }); }) })));
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  return { supply, begun, settle, end: async (name: string) => { ends.get(name)!.go(); await settle(); }, fail: async (name: string) => { ends.get(name)!.fail(new Error('no line')); await settle(); } };
}

describe('what is fetched behind the title', () => {
  it('comes one after another, in the order of the story', async () => {
    const { supply, begun, end } = shelf(['rock', 'village', 'egg']);
    supply.start();
    expect(begun).toEqual(['rock']);
    await end('rock');
    await end('village');
    expect(begun).toEqual(['rock', 'village', 'egg']);
    expect(supply.has(['rock', 'village'])).toBe(true);
    expect(supply.has(['egg'])).toBe(false);
  });
  it('lets whoever waits for something go first', async () => {
    const { supply, begun, end } = shelf(['rock', 'village', 'egg', 'court']);
    supply.start();
    let here = false;
    void supply.need(['court', 'rock']).then(() => { here = true; });
    await end('rock');
    expect(begun).toEqual(['rock', 'court']);
    expect(here).toBe(false);
    expect(supply.share(['court', 'rock'], 0.5)).toBeCloseTo(0.75);
    await end('court');
    expect(here).toBe(true);
    expect(begun.at(-1)).toBe('village');
  });
  it('tells whoever waits that something would not come, and tries again when asked again', async () => {
    const { supply, begun, end, fail } = shelf(['rock', 'village']);
    supply.start();
    let what = '';
    void supply.need(['rock']).catch((e: Error) => { what = e.message; });
    await fail('rock');
    expect(what).toBe('no line');
    void supply.need(['rock']).then(() => { what = 'here'; });
    expect(begun).toEqual(['rock', 'rock']);
    await end('rock');
    expect(what).toBe('here');
  });
  it('waits after a failure that nobody noticed, until somebody needs something', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { supply, begun, fail } = shelf(['rock', 'village']);
    supply.start();
    await fail('rock');
    expect(begun).toEqual(['rock']);
    void supply.need(['village', 'rock']);
    expect(begun).toEqual(['rock', 'village']);
    warn.mockRestore();
  });
  it('knows what each scene cannot do without', () => {
    expect(neededFor('a1_hum')).toEqual(['rock', 'village', 'cast']);
    expect(neededFor('a1_defend')).toEqual(['rock', 'village', 'cast', 'egg', 'lynx']);
    expect(neededFor('a2_growing')).not.toContain('rider');
    expect(neededFor('a2_raid')).toContain('rider');
    for (const scene of Object.keys(SCENES)) {
      const goods = neededFor(scene);
      expect(goods.slice(0, 3)).toEqual(['rock', 'village', 'cast']);
      if (/^a[34]/.test(scene)) expect(new Set(goods)).toEqual(new Set([...OPEN_SKY, ...goods]));
    }
  });
});

describe('work in slices', () => {
  it('is all done in the end, with rests between', async () => {
    let done = 0;
    RUSH.on = false;
    await bySlices((function* () { for (let i = 0; i < 50; i++) { done++; yield; } })());
    expect(done).toBe(50);
  });
});

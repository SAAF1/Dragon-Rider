import { describe, expect, it } from 'vitest';
import { Raid, RAID, off, type Flyer, type RaidEvents } from '../src/story/raid';

const MIDDLE = { x: 0, y: 300, z: 0 }, DECKS = [{ x: -200, y: 285, z: -60 }, { x: -200, y: 300, z: 40 }];
const setup = (clear?: () => number) => {
  const log: string[] = [];
  const on = Object.fromEntries(['diving', 'warned', 'spat', 'fled', 'burnt', 'struck', 'parried', 'hit'].map((k) => [k, () => log.push(k)])) as unknown as RaidEvents;
  return { raid: new Raid(MIDDLE, DECKS, on, clear), log, count: (k: string) => log.filter((l) => l === k).length };
};
const vael = (rest: Partial<Flyer> = {}): Flyer => ({ x: 0, y: 320, z: 0, heading: 0, pitch: 0, speed: 26, rolling: false, ...rest });
/** Turns after the nearest drake as Vael can, and spits when one is ahead. */
function pilot(raid: Raid, v: Flyer, dt: number, skill = { shoot: true, roll: true }): void {
  const foe = raid.raiders.filter((r) => r.mood !== 'flee' && r.mood !== 'gone').sort((a, b) => off(v, a) - off(v, b))[0];
  if (foe) {
    const turn = Math.atan2(Math.sin(Math.atan2(foe.x - v.x, foe.z - v.z) - v.heading), Math.cos(Math.atan2(foe.x - v.x, foe.z - v.z) - v.heading));
    v.heading += Math.max(-0.7 * dt, Math.min(0.7 * dt, turn));
    v.pitch += Math.max(-0.6 * dt, Math.min(0.6 * dt, Math.atan2(foe.y - v.y, Math.hypot(foe.x - v.x, foe.z - v.z)) - v.pitch));
  }
  v.x += Math.sin(v.heading) * Math.cos(v.pitch) * v.speed * dt;
  v.y += Math.sin(v.pitch) * v.speed * dt;
  v.z += Math.cos(v.heading) * Math.cos(v.pitch) * v.speed * dt;
  v.rolling = skill.roll && raid.bolts.some((b) => b.at < 0 && Math.hypot(b.x - v.x, b.y - v.y, b.z - v.z) < 15);
  if (skill.shoot && raid.aim(v) >= 0) raid.shoot(v);
}

describe('the raid', () => {
  it('sets the decks on fire and wears Vael down when the player only flies straight on', () => {
    const { raid, count } = setup(), v = vael();
    for (let t = 0; t < 90 && raid.health > 0; t += 0.05) { pilot(raid, v, 0.05, { shoot: false, roll: false }); raid.update(0.05, v); }
    expect(raid.burning.size).toBe(2);
    expect(count('warned')).toBeGreaterThan(2);
    expect(count('struck')).toBeGreaterThan(0);
    expect(raid.routed).toBe(0);
  });
  it('is won within minutes by someone who chases and spits, but not at once', () => {
    const { raid } = setup(), v = vael();
    let t = 0;
    for (; t < 300 && raid.routed < 2 && raid.health > 0; t += 0.05) { pilot(raid, v, 0.05); raid.update(0.05, v); }
    expect(raid.routed).toBe(2);
    expect(t).toBeGreaterThan(20); // and that is without a single wrong turn
    expect(t).toBeLessThan(150);
  });
  it('warns before each spit of wildfire, and a roll throws it back', () => {
    const { raid, log, count } = setup(), v = vael({ z: -300, y: 330 });
    for (let t = 0; t < 60 && !count('parried'); t += 0.05) {
      v.rolling = raid.bolts.some((b) => b.at < 0 && Math.hypot(b.x - v.x, b.y - v.y, b.z - v.z) < 15);
      raid.update(0.05, v);
    }
    expect(log.indexOf('warned')).toBeLessThan(log.indexOf('spat'));
    expect(count('parried')).toBe(1);
    for (let t = 0; t < 3 && !count('hit'); t += 0.05) raid.update(0.05, v);
    expect(count('hit')).toBe(1);
  });
  it('breaks off a dive on the village when the drake is hit', () => {
    const { raid, count } = setup(), v = vael();
    const [r] = raid.raiders;
    for (let t = 0; t < 20 && r!.mood !== 'dive'; t += 0.05) raid.update(0.05, vael({ y: 900 }));
    Object.assign(v, { x: r!.x - Math.sin(r!.heading) * 40, y: r!.y, z: r!.z - Math.cos(r!.heading) * 40, heading: r!.heading, pitch: r!.pitch });
    expect(raid.shoot(v)).toBe(true);
    expect(raid.shoot(v)).toBe(false);
    for (let t = 0; t < 1.5 && r!.mood === 'dive'; t += 0.05) raid.update(0.05, vael({ y: 900 }));
    expect(r!.mood).toBe('reel');
    expect(count('burnt')).toBe(0);
  });
  it('throws a drake over when Vael rushes past it', () => {
    const { raid } = setup(), [r] = raid.raiders;
    raid.update(0.05, vael({ x: r!.x + 8, y: r!.y, z: r!.z, speed: 45 }));
    expect(r!.mood).toBe('reel');
    expect(r!.resolve).toBe(RAID.resolve - RAID.shock);
  });
  it('climbs away from rock', () => {
    const { raid } = setup(() => 0.5), [r] = raid.raiders, y = r!.y;
    for (let t = 0; t < 3; t += 0.05) raid.update(0.05, vael({ y: 900 }));
    expect(r!.y).toBeGreaterThan(y + 20);
  });
});

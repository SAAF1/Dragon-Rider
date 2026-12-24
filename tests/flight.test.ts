import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Collider, type Contact } from '../src/physics/collider';
import { BODY_RADIUS, Bumper } from '../src/physics/contact';
import { idlePilot, startFlight, STEP, stepFlight, TUNING, type FlightState, type Pilot } from '../src/physics/flightModel';
import { JETS, stillAir, THERMALS, windAt } from '../src/physics/wind';

const calm = { x: 0, y: 0, z: 0 };
const DEG = Math.PI / 180;
const energy = (s: FlightState) => 9.81 * s.position.y + s.airspeed ** 2 / 2;
/** Fly for some seconds and return the state, calling each after every step. */
function fly(s: FlightState, seconds: number, hold: Partial<Pilot> = {}, each?: (s: FlightState) => void, wind = calm): FlightState {
  const pilot = { ...idlePilot(), ...hold };
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    stepFlight(s, pilot, wind, s.position.y);
    each?.(s);
  }
  return s;
}
const aloft = (speed = 26, y = 800) => startFlight({ x: 0, y, z: 0 }, 0, speed);

describe('flight model', () => {
  it('holds height and cruising speed with hands off', () => {
    const s = fly(aloft(), 40);
    expect(Math.abs(s.position.y - 800)).toBeLessThan(25);
    expect(s.airspeed).toBeGreaterThan(20);
    expect(s.airspeed).toBeLessThan(TUNING.cruise + 1);
    expect(s.effort).toBeLessThan(0.5);
  });

  it('gains height only by beating', () => {
    const start = energy(aloft());
    const climbed = fly(aloft(), 20, { pitch: 0.5, beat: 1 });
    expect(climbed.position.y).toBeGreaterThan(930);
    expect(energy(climbed)).toBeGreaterThan(start + 1200);
    // A glide on still wings loses energy all the way
    let last = Infinity;
    fly(fly(aloft(30), 3, { pitch: -0.2 }), 12, { pitch: -0.2 }, (s) => {
      expect(energy(s)).toBeLessThan(last + 1e-6);
      last = energy(s);
    });
  });

  it('glides far on spread wings', () => {
    const s = fly(aloft(), 20, { pitch: -0.12 });
    expect(s.position.z / (800 - s.position.y)).toBeGreaterThan(6);
    expect(s.effort).toBeLessThan(0.05);
  });

  it('turns height into speed in a dive and speed into height in a pull-out', () => {
    const s = aloft(26, 1500);
    fly(s, 6, { tuck: 1, pitch: -1 });
    const bottom = s.position.y;
    expect(s.airspeed).toBeGreaterThan(55);
    expect(s.airspeed).toBeLessThan(95);
    expect(bottom).toBeLessThan(1350);
    let [load, before] = [0, energy(s)];
    fly(s, 10, { pitch: 1 }, () => { load = Math.max(load, s.load); });
    expect(load).toBeGreaterThan(2.2);
    expect(load).toBeLessThanOrEqual(TUNING.maxLoad + 1e-9);
    expect(s.position.y).toBeGreaterThan(bottom + 40);
    expect(energy(s)).toBeLessThan(before);
  });

  it('stalls when it climbs without beating, then recovers by itself', () => {
    const s = aloft();
    let worst = 0;
    fly(s, 14, { pitch: 1 }, () => { worst = Math.max(worst, s.stall); });
    expect(worst).toBeGreaterThan(0.25);
    fly(s, 10);
    expect(s.stall).toBeLessThan(0.1);
    expect(s.airspeed).toBeGreaterThan(17);
    expect(s.position.y).toBeGreaterThan(700);
  });

  it('turns to the side it banks to, tighter when slower, and levels out again', () => {
    const turned = (speed: number, roll: number) => fly(aloft(speed), 1.5, { roll }).heading;
    expect(turned(24, 1)).toBeLessThan(-0.5); // right is towards -x when flying along +z
    expect(turned(24, -1)).toBeCloseTo(-turned(24, 1), 6);
    expect(Math.abs(turned(22, 1))).toBeGreaterThan(Math.abs(turned(50, 1)));
    const s = fly(aloft(), 3, { roll: 1 });
    expect(s.bank).toBeGreaterThan(50 * DEG);
    fly(s, 2);
    expect(Math.abs(s.bank)).toBeLessThan(3 * DEG);
  });

  it('flares to slow down without dropping', () => {
    const s = fly(aloft(30), 5, { flare: 1 });
    expect(s.airspeed).toBeLessThan(16);
    expect(s.position.y).toBeGreaterThan(770);
    expect(s.pitch).toBeGreaterThan(15 * DEG);
  });

  it('cannot hover, however hard it beats', () => {
    const s = aloft(2);
    let speed = 0;
    fly(s, 8, { beat: 1 }, () => { speed = Math.max(speed, s.airspeed); });
    expect(speed).toBeGreaterThan(18);
  });

  it('levels out of a full dive over the sea before touching it', () => {
    const s = aloft(26, 350);
    let low = Infinity;
    fly(s, 25, { pitch: -1, tuck: 1 }, () => { low = Math.min(low, s.position.y); });
    expect(low).toBeGreaterThan(-1);
    expect(Math.abs(s.position.y)).toBeLessThan(12);
  });

  it('is carried by the wind without losing airspeed', () => {
    const s = fly(aloft(), 10, {}, undefined, { x: 0, y: 8, z: 0 });
    expect(s.position.y).toBeGreaterThan(850);
    expect(s.airspeed).toBeGreaterThan(20);
  });

  it('stays below the ceiling and finite under wild input', () => {
    const s = aloft(26, 3100);
    fly(s, 60, { pitch: 1, beat: 1 });
    expect(s.position.y).toBeLessThan(TUNING.ceiling + 60);
    const pilot = idlePilot();
    for (let i = 0; i < 40000; i++) {
      if (i % 50 === 0) {
        const r = (k: number) => Math.sin(i * k * 12.9898) * 1.3;
        Object.assign(pilot, { pitch: r(1), roll: r(2), beat: +(r(3) > 0), tuck: +(r(4) > 0.3), flare: +(r(5) > 0.6) });
      }
      stepFlight(s, pilot, calm, 500);
    }
    for (const v of [...Object.values(s.position), ...Object.values(s.air), s.heading, s.pitch, s.bank, s.beat]) expect(Number.isFinite(v)).toBe(true);
    expect(s.airspeed).toBeLessThan(110);
  });
});

describe('wind', () => {
  it('rises in thermals, runs along the canyon and is still elsewhere', () => {
    const air = stillAir();
    const t = THERMALS[0]!;
    expect(windAt({ x: t.x, y: 300, z: t.z }, air).wind.y).toBeGreaterThan(t.lift * 0.9);
    const j = JETS[0]!;
    const middle = { x: j.from[0], y: 52, z: (j.from[2] + j.to[2]) / 2 };
    expect(windAt(middle, air).wind.z).toBeLessThan(-j.speed * 0.9);
    expect(air.jet).toBeGreaterThan(0.9);
    expect(windAt({ x: 2900, y: 100, z: 2900 }, air)).toEqual(stillAir());
  });
});

const solid = (geometry: THREE.BufferGeometry, matrix = new THREE.Matrix4()) =>
  ({ position: geometry.attributes.position!.array, index: geometry.index!.array, matrix: matrix.elements });
const contact: Contact = { distance: 0, x: 0, y: 0, z: 0 };

describe('collider', () => {
  const place = new THREE.Matrix4().compose(new THREE.Vector3(100, 20, -40), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.7), new THREE.Vector3(1.5, 0.8, 1.5));
  const rocks = new Collider([solid(new THREE.SphereGeometry(30, 48, 32)), solid(new THREE.BoxGeometry(40, 60, 20, 6, 6, 6), place)]);

  it('finds the nearest surface and which way is out', () => {
    expect(rocks.nearest({ x: 0, y: 33, z: 0 }, 5, contact)).toBe(true);
    expect(contact.distance).toBeCloseTo(3, 1);
    expect(contact.y).toBeCloseTo(1, 2);
    expect(rocks.nearest({ x: 0, y: 40, z: 0 }, 5, contact)).toBe(false);
    // Just behind the surface it still points outwards
    expect(rocks.nearest({ x: 29, y: 0.4, z: 0.3 }, 3, contact)).toBe(true);
    expect(contact.distance).toBeLessThan(0);
    expect(contact.x).toBeGreaterThan(0.95);
  });
  it('agrees with an exact answer on a turned and stretched box', () => {
    const inverse = place.clone().invert(), box = new THREE.Box3(new THREE.Vector3(-20, -30, -10), new THREE.Vector3(20, 30, 10));
    for (let i = 0; i < 200; i++) {
      const p = new THREE.Vector3(Math.sin(i * 7.1) * 40, Math.sin(i * 3.3) * 34, Math.sin(i * 5.7) * 40).add(new THREE.Vector3(100, 20, -40));
      const local = p.clone().applyMatrix4(inverse);
      if (box.containsPoint(local)) continue;
      const true_ = box.clampPoint(local, new THREE.Vector3()).applyMatrix4(place).distanceTo(p);
      const hit = rocks.nearest(p, 12, contact);
      expect(hit).toBe(true_ < 12);
      if (hit) expect(contact.distance).toBeCloseTo(true_, 3);
    }
  });
  it('sweeps a ball up to a wall', () => {
    expect(rocks.sweep({ x: -80, y: 0, z: 0 }, { x: 20, y: 0, z: 0 }, 2)).toBeCloseTo(0.48, 1);
    expect(rocks.sweep({ x: -80, y: 60, z: 0 }, { x: 20, y: 60, z: 0 }, 2)).toBe(1);
  });
});

describe('contact', () => {
  /** A pocket: floor, back wall and two walls that close in on each other, with a roof. */
  const wall = (x: number, y: number, z: number, turn: number) => solid(
    new THREE.BoxGeometry(120, 120, 10, 12, 12, 1), new THREE.Matrix4().makeRotationY(turn).setPosition(x, y, z));
  const pocket = new Collider([
    wall(0, 0, 60, 0), wall(-30, 0, 20, 1.2), wall(30, 0, 20, -1.2),
    solid(new THREE.BoxGeometry(200, 10, 200, 20, 1, 20), new THREE.Matrix4().makeTranslation(0, 40, 0)),
  ]);
  const crash = (rocks: Collider, s: FlightState, seconds: number, hold: Partial<Pilot>, water = -1e4) => {
    const bumper = new Bumper(rocks, s.position);
    let deepest = Infinity, hit = 0;
    fly(s, seconds, hold, () => {
      bumper.resolve(s, water);
      hit = Math.max(hit, bumper.impact);
      if (rocks.nearest(s.position, BODY_RADIUS, contact)) deepest = Math.min(deepest, contact.distance);
    });
    return { deepest, hit };
  };

  it('glances off a cliff at any speed and flies on', () => {
    const cliff = new Collider([solid(new THREE.BoxGeometry(600, 600, 60, 40, 40, 4), new THREE.Matrix4().makeTranslation(0, 200, 130))]);
    for (const speed of [15, 30, 60, 90]) {
      const s = startFlight({ x: 3, y: 200, z: 0 }, 0, speed);
      const { deepest, hit } = crash(cliff, s, 12, {});
      expect(hit).toBeGreaterThan(5);
      expect(deepest).toBeGreaterThan(0);
      expect(s.position.z).toBeLessThan(400);
      expect(s.airspeed).toBeGreaterThan(12);
      expect(Math.hypot(s.position.x - 3, s.position.y - 200, s.position.z)).toBeGreaterThan(100);
    }
  });
  it('is never trapped, even when flown into a dead end', () => {
    for (const roll of [-0.6, 0, 0.3]) {
      const s = startFlight({ x: 0, y: 5, z: -60 }, 0, 30);
      const { deepest } = crash(pocket, s, 30, { beat: 1, roll });
      expect(deepest).toBeGreaterThan(-0.5);
      const from = { ...s.position };
      crash(pocket, s, 12, { beat: 1 });
      expect(Math.hypot(s.position.x - from.x, s.position.y - from.y, s.position.z - from.z)).toBeGreaterThan(20);
    }
  });
  it('skips off the sea instead of falling through', () => {
    const s = startFlight({ x: 0, y: 3, z: 0 }, 0, 40);
    s.air.y = -30;
    let low = Infinity;
    const bumper = new Bumper(new Collider([]), s.position);
    fly(s, 6, {}, () => { bumper.resolve(s, 0); low = Math.min(low, s.position.y); });
    expect(low).toBeGreaterThanOrEqual(BODY_RADIUS * 0.6);
    expect(s.airspeed).toBeGreaterThan(18);
  });
});

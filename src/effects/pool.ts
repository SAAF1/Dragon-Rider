import * as THREE from 'three/webgpu';
import {
  cameraPosition, cameraWorldMatrix, clamp, cos, cross, exp, float, floor, Fn, fract, If, instancedBufferAttribute, length, log2, max, min, mix, mod, normalize,
  positionGeometry, positionWorld, pow, select, sin, smoothstep, sqrt, texture, varyingProperty, vec2, vec3, vec4,
} from 'three/tsl';
import type { Vec3 } from '../physics/flightModel';
import { fireOn } from '../light/fires';
import { shared } from '../light/shared';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import { overSolid, softly } from '../rendering/behind';
import { vapour } from '../rendering/froth';
import { leafMaterial } from './litter';

type Float = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;

/** Things in the air at once: those that stay (chimneys, updrafts, everything that burns on), and those that come and go. */
const STAY = 700, PASS = 2400, ROOM = STAY + PASS;
const FLAME = 0, SMOKE = 1, EMBER = 2, LEAF = 3, DROPS = 4, TRAIL = 5;
/** Groups of four numbers for each. */
const GROUPS = 5;
/** Brightness of a thick, hot flame, on the scale of the sun's light. More, and film shows it white. */
export const FIERCE = 1.9;

/** A tongue of fire. foot: where it stands. height: up to its tip, in metres. lean: how far the wind pushes that tip aside. */
export interface Tongue { height: number; lean?: Vec3; light?: number; /** Pictures of the flame per second. */ pace?: number; wide?: number; seed?: number; /** Seconds until it has burnt out. Without it, it burns until it is put out. */ life?: number; /** Flies off instead of standing, in metres per second. Its tip then points along `lean`, one metre long. */ going?: Vec3; drag?: number }
/** A puff of smoke or steam. */
export interface Puff {
  size: number; life: number;
  /** How many times its first size it is in the end. */
  grow?: number;
  /** Metres per second that it climbs by its own warmth. */
  rise?: number;
  /** 0 soot, 1 steam. */
  white?: number;
  cover?: number;
  /** Torn and shapeless from the start, like vapour, and not a rolling ball first. */
  soft?: boolean;
  /** Spray and not smoke: it is as white as its water, and the sun behind one's back puts a bow in it. The way out from the cliff before which it hangs, one metre long. */
  wet?: Vec3;
  drag?: number;
  /** Share of the wind that takes it along. */
  carried?: number;
  /** Light from a fire right below, which it soon leaves behind. */
  under?: THREE.Color | undefined;
  /** Starts over whenever its life is done, begun this many seconds ago. */
  again?: number;
}
/** A glowing speck. */
export interface Ember {
  size: number; life: number; colour: THREE.Color;
  /** Metres per second and second that it falls. Below zero it is so light that hot air takes it up. */
  fall?: number;
  /** Height of the ground, off which it bounces. */
  floor?: number;
  drag?: number;
  carried?: number;
  /** Metres that it dances about. */
  dance?: number;
}

/** Something that stays until it is let go. */
export interface Hold { readonly slots: number[] }

const f = (n: unknown) => n as Float, v3 = (n: unknown) => n as V3;

/** One picture out of a film of 64, 8 by 8, the top row first. */
const frame = (map: THREE.Texture, n: Float, cell: V2, level: Float): V4 => {
  const row = floor(n.div(8));
  return texture(map, vec2(n.sub(row.mul(8)).add(cell.x), row.add(cell.y.oneMinus())).div(8)).level(level as never) as unknown as V4;
};
export const film = (map: THREE.Texture, n: Float, cell: V2, level: Float): V4 => {
  const first = floor(n), kept = clamp(cell, 0.012, 0.988) as V2;
  return mix(frame(map, first as Float, kept, level), frame(map, mod(first.add(1), 64) as Float, kept, level), fract(n)) as unknown as V4;
};

/** All that burns, glows, smokes and drifts, in one draw. The graphics chip moves everything by itself from the moment and the speed it was given. */
export class Pool {
  readonly object: THREE.Mesh;
  /** Straw. */
  readonly litter: THREE.Mesh;
  /** When the last of it will have come down. */
  private leafless = 0;
  /** Kept apart, so that each sends only what has changed to the graphics chip. */
  private readonly groups = Array.from({ length: GROUPS }, () => new THREE.InstancedBufferAttribute(new Float32Array(ROOM * 4), 4));
  private readonly time = shared(0);
  /** Places for things that stay, the lowest last. */
  private readonly free = Array.from({ length: STAY }, (_, i) => STAY - 1 - i);
  private readonly shape = new THREE.InstancedBufferGeometry();
  private next = 0;
  /** One more than the highest place that is taken by something that stays. */
  private highest = 0;
  /** When each of the things that come and go will be gone, and how many places they take up just now. */
  private readonly ends = new Float64Array(PASS);
  private wide = 0;
  /** Fewer things in the air for slow machines. */
  share = 1;

  constructor(flames: THREE.Texture, smoke: THREE.Texture) {
    const { shape } = this, plane = new THREE.PlaneGeometry(1, 1, 1, 3).translate(0, 0.5, 0);
    shape.index = plane.index;
    shape.setAttribute('position', plane.attributes.position!);
    shape.setAttribute('uv', plane.attributes.uv!);
    shape.instanceCount = ROOM;
    const material = overSolid(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    // The light is worked out with its cover in it, so a flame can add its own and still hide what is behind
    material.blendSrc = THREE.OneFactor;
    const [place, picture] = this.shaders(flames, smoke);
    material.positionNode = place;
    const seen = picture.toVar();
    material.colorNode = seen.rgb;
    material.opacityNode = seen.a;
    this.object = new THREE.Mesh(shape, material);
    this.object.name = 'effects';
    this.object.frustumCulled = false;
    this.object.renderOrder = 6;
    this.object.visible = false;
    this.litter = new THREE.Mesh(shape, this.solid());
    this.litter.name = 'litter';
    this.litter.frustumCulled = false;
    this.litter.visible = false;
  }

  get now(): number {
    return this.time.value;
  }

  /** The game's clock. Call before anything is let loose, and before drawing. */
  tick(time: number): void {
    // A clock that went back means another game: nothing of the old one is left
    if (time < this.time.value - 1) this.clear();
    this.time.value = time;
    while (this.wide && this.ends[this.wide - 1]! < time) this.wide--;
    this.shape.instanceCount = this.wide ? STAY + this.wide : this.highest;
    this.object.visible = this.shape.instanceCount > 0;
    this.litter.visible = time < this.leafless;
  }

  /** Everything that comes and goes is gone. */
  clear(): void {
    for (const group of this.groups) {
      group.array.fill(0, STAY * 4);
      group.clearUpdateRanges();
      group.needsUpdate = true;
    }
    this.ends.fill(0);
    this.wide = 0;
  }

  // ---- Letting things loose

  /** Keeps places for things that stay, as many as are left. */
  hold(count: number): Hold {
    const slots = count > 0 ? this.free.splice(-Math.min(count, this.free.length)).reverse() : [];
    this.highest = Math.max(this.highest, ...slots.map((i) => i + 1));
    return { slots };
  }

  drop({ slots }: Hold): void {
    for (const i of slots) this.empty(i);
    this.free.push(...slots.splice(0));
    this.free.sort((a, b) => b - a);
    const empty = new Set(this.free);
    while (this.highest && empty.has(this.highest - 1)) this.highest--;
  }

  empty(slot: number | undefined): void {
    if (slot !== undefined) this.write(slot, [0, -1e4, 0, 0, 0, 0, 0, 0]);
  }

  /** before: seconds ago that it was let loose, for things thrown off along the way of something fast. */
  flame(foot: Vec3, { height, lean, light = 1, pace = 26, wide = 1, seed = Math.random() * 9, life = 0, going, drag = 1.4 }: Tongue, slot?: number, before = 0): void {
    this.write(slot ?? this.pass(life), [
      foot.x, foot.y, foot.z, life ? this.now - before : 0, lean?.x ?? 0, lean?.y ?? 0, lean?.z ?? 0, height, FLAME, life || 1e6, drag, seed, light, pace, wide, going ? 1 : 0, going?.x ?? 0, going?.y ?? 0, going?.z ?? 0, 0,
    ]);
  }

  puff(at: Vec3, going: Vec3, { size, life, grow = 4, rise = 0.6, white = 0.15, cover = 0.5, drag = 1, carried = 1, under, again, soft = false, wet }: Puff, slot?: number, before = 0): void {
    this.write(slot ?? this.pass(life - before), [
      at.x, at.y, at.z, again === undefined ? this.now - before : -again, going.x, going.y, going.z, size, SMOKE, again === undefined ? life : -life, drag, Math.random() * 9, grow, rise, white, cover + (soft ? 2 : 0) + (wet ? 4 : 0), wet?.x ?? under?.r ?? 0, wet?.y ?? under?.g ?? 0, wet?.z ?? under?.b ?? 0, carried,
    ]);
  }

  ember(at: Vec3, going: Vec3, { size, life, colour, fall = 9.8, floor: ground = -1e4, drag = 0.6, carried = 0, dance = 0 }: Ember, before = 0): void {
    this.write(this.pass(life), [
      at.x, at.y, at.z, this.now - before, going.x, going.y, going.z, size, EMBER, life, drag, Math.random() * 9, colour.r, colour.g, colour.b, ground, fall, carried, dance, 0,
    ]);
  }

  /** A handful of drops that fly together, seen as streaks. size: metres across all of them. fast: how fast they fall in the end, when the air holds them. */
  drops(at: Vec3, going: Vec3, { size, life, wet, cover = 0.7, fast = 22, grow = 2 }: { size: number; life: number; /** The way out from the cliff. */ wet: Vec3; cover?: number; fast?: number; grow?: number }, before = 0): void {
    this.write(this.pass(life - before), [at.x, at.y, at.z, this.now - before, going.x, going.y, going.z, size, DROPS, life, 9.8 / fast, Math.random() * 9, grow, 0, 0, cover, wet.x, wet.y, wet.z, 0.35]);
  }

  /**
   * One piece of a trail that something fast leaves in the air: a ribbon of mist along its way, not a ball. Neighbours overlap by half and share one
   * ragged pattern, so that the whole trail is one torn band. at: its middle. way: the way flown, one metre long. long: metres between two pieces.
   * run: metres flown so far. of: a number of its own for each trail.
   */
  trail(at: Vec3, way: Vec3, going: Vec3, { long, run, of, wide, life, grow = 4, cover = 0.5, white = 1, carried = 0.5 }: { long: number; run: number; of: number; wide: number; life: number; grow?: number; cover?: number; white?: number; carried?: number }, before = 0): void {
    if (before >= life) return;
    this.write(this.pass(life - before), [at.x, at.y, at.z, this.now - before, way.x * long, way.y * long, way.z * long, wide, TRAIL, life, run, of, grow, white, cover, 0, going.x, going.y, going.z, carried]);
  }

  /** A leaf or a blade of straw that a gust throws up from the ground, and that sinks again. */
  chaff(at: Vec3, going: Vec3, { size, life, colour, high }: { size: number; life: number; colour: THREE.Color; high: number }): void {
    this.write(this.pass(life), [at.x, at.y, at.z, this.now, going.x, high, going.z, size, LEAF, life, 2.2, Math.random() * 9, colour.r, colour.g, colour.b, 0, 2 + Math.random() * 5, 0, 0, 0]);
  }

  private pass(life: number): number {
    this.object.visible = true;
    // The first place that is free, so that few things take up few places. When all are taken, one after another has to go
    const free = this.ends.findIndex((end) => end <= this.now);
    this.next = free < 0 ? (this.next + 1) % PASS : free;
    this.ends[this.next] = this.now + life;
    this.wide = Math.max(this.wide, this.next + 1);
    this.shape.instanceCount = STAY + this.wide;
    return STAY + this.next;
  }

  private write(slot: number, numbers: number[]): void {
    if (numbers[8] === LEAF) {
      this.leafless = Math.max(this.leafless, numbers[3]! + numbers[9]!);
      this.litter.visible = true;
    }
    this.groups.forEach((group, k) => {
      for (let i = 0; i < 4; i++) group.array[slot * 4 + i] = numbers[k * 4 + i] ?? 0;
      group.addUpdateRange(slot * 4, 4);
      group.needsUpdate = true;
    });
  }

  // ---- Drawing them

  private solid(): THREE.Material {
    const [from, speed, look, own, more] = this.read();
    // Straw that a gust throws up and out, and that sinks again
    return leafMaterial(() => {
      const life = look.y.max(1e-3).toVar(), age = max(this.time.sub(from.w), 0).toVar(), share = age.div(life).toVar(), seed = f(look.w);
      const slowed = age.mul(look.z.max(1e-3)).negate().exp().oneMinus().div(look.z.max(1e-3));
      const spot = from.xyz.add(vec3(speed.x, 0, speed.z).mul(slowed)).add(vec3(0, speed.y.mul(share).mul(share.oneMinus()).mul(4), 0)).toVar() as unknown as V3, away = length(spot.sub(cameraPosition));
      const size = max(speed.w, away.mul(0.006)).mul(smoothstep(0, 0.06, share)).mul(smoothstep(1, 0.9, share)).mul(smoothstep(0.4, 1.2, away)) as Float;
      return { spot, size, spin: age.mul(more.x).add(seed.mul(9)) as Float, colour: own.xyz as unknown as V3, alive: speed.w.greaterThan(0).and(share.lessThan(1)).and(look.x.sub(LEAF).abs().lessThan(0.5)) };
    });
  }

  private read(): [V4, V4, V4, V4, V4] {
    return this.groups.map((group) => instancedBufferAttribute(group, 'vec4')) as unknown as [V4, V4, V4, V4, V4];
  }

  private shaders(flames: THREE.Texture, smoke: THREE.Texture): [V3, V4] {
    const [from, speed, look, own, more] = this.read();
    /** Kind, share of its life, seed, and brightness or cover. */
    const what = varyingProperty('vec4', 'fxWhat') as unknown as V4;
    /** Across -1..1 and along 0..1, picture of the film, and how small its details get. */
    const at = varyingProperty('vec4', 'fxAt') as unknown as V4;
    /** Light on smoke: from above, from below, and from the sun with the way to it on the screen. */
    const above = varyingProperty('vec3', 'fxAbove') as unknown as V3, below = varyingProperty('vec3', 'fxBelow') as unknown as V3, sunny = varyingProperty('vec3', 'fxSunny') as unknown as V3;
    const way = varyingProperty('vec4', 'fxWay') as unknown as V4;
    const right = v3(cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz), over = v3(cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz);
    const across = f(positionGeometry.x), up = f(positionGeometry.y);

    /** Water hangs before a cliff, and the map of light is coarser than the gap between them: it is read a way out from the rock, as terrainWater.ts does for its sheets. rgb: from all sides, a: share of the sun. */
    const onWater = (p: V3, out: V3): V4 => {
      const open = p.add(out.mul(26)).toVar() as unknown as V3;
      return vec4(v3(LIGHT.fill(open, normalize(out.add(vec3(0, 0.6, 0))) as V3)).mul(0.17).add(v3(LIGHT.cloudShade).mul(0.88)).add(v3(fireOn(p)).mul(0.26)), max(LIGHT.sunShare(open), LIGHT.sunShare(p.add(out.mul(64)) as V3).mul(0.85))) as unknown as V4;
    };

    const place = Fn(() => {
      const kind = f(look.x), life = look.y.abs().max(1e-3).toVar(), since = this.time.sub(from.w).toVar();
      const age = max(select(look.y.lessThan(0), mod(since, life), since), 0).toVar(), share = f(age.div(life)).toVar();
      const alive = speed.w.greaterThan(0).and(share.lessThan(1)).and(kind.sub(LEAF).abs().greaterThan(0.5)).toVar();
      const drag = look.z.max(1e-3), slowed = age.mul(drag).negate().exp().oneMinus().div(drag).toVar();
      const seed = f(look.w), spot = from.xyz.toVar(), out = vec3(0).toVar();
      above.assign(vec3(0)); below.assign(vec3(0)); sunny.assign(vec3(0)); way.assign(vec4(0, 0, 0, 1));
      at.assign(vec4(across.mul(2), up, 0, 0));
      what.assign(vec4(kind, share, seed, own.x));
      const eye = (p: unknown) => length(v3(p).sub(cameraPosition));

      If(kind.lessThan(FLAME + 0.5), () => {
        const high = speed.w.mul(mix(float(1), share.mul(0.35).add(0.75), look.y.lessThan(1e5).select(float(1), float(0)))).toVar();
        const toEye = normalize(cameraPosition.sub(spot)).toVar(), lean = speed.xyz;
        // Seen from above, a flat picture of a flame would be a line. It then lies towards the top of the picture instead
        const steep = toEye.y.abs().toVar();
        const rises = vec3(0, 1, 0).mul(high).add(over.mul(high).mul(smoothstep(0.55, 1, steep)).mul(0.55)).toVar();
        const flies = own.w.greaterThan(0.5).toVar(), swells = share.mul(1.5).add(0.45).toVar();
        // One that was blown out lies along its way, slows down and is borne up by its heat
        const forth = lean.mul(speed.w).mul(swells).toVar();
        spot.addAssign(select(flies, more.xyz.mul(slowed).add(vec3(0, age.mul(age).mul(2.2), 0)).add(forth.mul(up.sub(0.12))), rises.mul(up.sub(0.06)).add(lean.mul(up.mul(up)))));
        const along = select(flies, forth, rises.add(lean.mul(up.mul(2))));
        const side = normalize(cross(along, toEye).add(right.mul(1e-3)));
        // Seen from the front its length shrinks to nothing, but it is still a ball of fire
        out.assign(spot.add(side.mul(across).mul(select(flies, speed.w.mul(swells), high)).mul(0.5).mul(own.z)));
        out.addAssign(select(flies, over.mul(up.sub(0.5)).mul(speed.w).mul(swells).mul(smoothstep(0.75, 1, lean.dot(toEye).abs())).mul(0.5), vec3(0)));
        at.assign(vec4(across.mul(2), up, fract(this.time.mul(own.y).div(64).add(seed.mul(0.37))).mul(64), log2(eye(out).mul(0.26).div(high).max(1))));
        // Nobody looks at a fire from inside it: it thins out right before the camera
        way.assign(vec4(smoothstep(0.4, 1.1, eye(out).div(high.add(0.25))), 0, 0, 1));
      }).ElseIf(kind.lessThan(SMOKE + 0.5), () => {
        const blown = AIR.wind.mul(AIR.gust(from.xz as V2).mul(1.1).add(0.45)).mul(more.w).mul(age.sub(slowed)), stir = age.mul(0.5).add(seed.mul(7));
        spot.addAssign(speed.xyz.mul(slowed).add(vec3(blown.x, own.y.mul(age.sub(slowed.mul(0.4))), blown.y)));
        spot.addAssign(vec3(sin(stir), sin(stir.mul(1.3).add(2)).mul(0.4), cos(stir.mul(0.9))).mul(speed.w).mul(share).mul(own.x).mul(0.22));
        // Water that falls fast is drawn out along its way instead of rolling
        const wet = own.w.greaterThan(3.5).toVar(), falls = select(wet, smoothstep(5, 14, speed.y.negate()), float(0)).toVar(), long = falls.mul(speed.y.abs()).mul(age.mul(drag).negate().exp()).mul(0.09).add(1).toVar();
        // A puff fills about half of its picture
        const size = speed.w.mul(mix(float(1), own.x, pow(share, 0.65))).mul(1.9).toVar();
        const turn = seed.mul(5.3).add(share.mul(sin(seed.mul(9)))).mul(falls.oneMinus()).toVar(), c = cos(turn).toVar(), s = sin(turn).toVar();
        const a = across, b = up.sub(0.5);
        out.assign(spot.add(right.mul(a.mul(c).sub(b.mul(s))).add(over.mul(a.mul(s).add(b.mul(c).mul(long)))).mul(size)));
        const kept = select(wet, own.w.sub(4), own.w).toVar(), soft = kept.greaterThan(1.5).toVar();
        at.assign(vec4(a.mul(2), up, select(soft, share.mul(0.4).add(0.56), share.mul(0.96)).mul(63), log2(eye(spot).mul(0.19).div(size).max(1))));
        // One reading of the light is enough for a whole puff
        const sight = normalize(spot.sub(cameraPosition)).toVar() as unknown as V3;
        const hides = LIGHT.mistShare(v3(cameraPosition), v3(spot)).oneMinus().toVar();
        const glow = v3(fireOn(v3(spot))).mul(0.3).toVar(), white = own.z.mul(hides).div(Math.PI).toVar();
        above.assign(v3(LIGHT.fill(v3(spot), vec3(0, 1, 0) as V3)).mul(1.4).add(glow).mul(white));
        below.assign(v3(LIGHT.fill(v3(spot), vec3(0, -1, 0) as V3)).mul(1.4).add(glow).add(more.xyz.mul(exp(share.mul(-7)))).mul(white));
        const ahead = max(sight.dot(LIGHT.sun), 0);
        sunny.assign(v3(LIGHT.sunlight).mul(LIGHT.sunShare(v3(spot))).mul(pow(ahead, 5).mul(1.6).add(0.75)).mul(white));
        what.z.assign(-1);
        If(wet, () => {
          // more: the way out from the cliff
          const light = onWater(v3(spot), v3(more.xyz)).toVar();
          above.assign(light.rgb.mul(1.3).mul(own.z).mul(hides));
          below.assign(light.rgb.mul(0.8).mul(own.z).mul(hides));
          sunny.assign(v3(LIGHT.sunlight).mul(light.a).mul(pow(ahead, 5).mul(0.3).add(0.26)).mul(own.z).mul(hides));
          what.z.assign(light.a.mul(hides));
        });
        way.assign(vec4(right.dot(LIGHT.sun).mul(c).add(over.dot(LIGHT.sun).mul(s)), over.dot(LIGHT.sun).mul(c).sub(right.dot(LIGHT.sun).mul(s)), sight.dot(LIGHT.sun), hides));
        what.w.assign(select(soft, kept.sub(2), kept).mul(smoothstep(0, 0.03, share)).mul(pow(share.oneMinus(), 1.25)).mul(smoothstep(size.mul(0.2), size.mul(0.75), eye(spot))));
        // Which way is up on the picture itself
        at.x.assign(a.mul(2));
      }).ElseIf(kind.lessThan(EMBER + 0.5), () => {
        const flies = (t: Float): V3 => {
          const slow = t.mul(drag).negate().exp().oneMinus().div(drag), g = more.x;
          const high = from.y.sub(own.w).max(0), fast = sqrt(speed.y.mul(speed.y).add(g.max(0.01).mul(high).mul(2)));
          const lands = speed.y.add(fast).div(g.max(0.01)), again = fast.mul(0.38), second = again.mul(2).div(g.max(0.01)), third = second.mul(0.38);
          const t1 = t.sub(lands), t2 = t1.sub(second), arc = (u: Float, s0: Float) => s0.mul(u).sub(g.mul(0.5).mul(u).mul(u)).max(0);
          const falls = select(t1.lessThan(0), speed.y.mul(t).sub(g.mul(0.5).mul(t).mul(t)), high.negate().add(select(t2.lessThan(0), arc(t1 as Float, again as Float), select(t2.lessThan(third), arc(t2 as Float, again.mul(0.38) as Float), float(0)))));
          const y = select(g.greaterThan(0), falls, speed.y.mul(slow).sub(g.mul(t)));
          // Each touch of the ground takes part of its speed
          const flat = min(slow, select(g.greaterThan(0), lands.add(t1.max(0).mul(0.45).min(0.3)), slow)), blown = AIR.wind.mul(more.y).mul(t.sub(slow));
          const phase = t.mul(5).add(seed.mul(11)), dance = more.z.mul(t.min(1));
          return from.xyz.add(vec3(speed.x.mul(flat).add(blown.x), y, speed.z.mul(flat).add(blown.y))).add(vec3(sin(phase), sin(phase.mul(1.4).add(1)).mul(0.5), cos(phase.mul(0.8))).mul(dance)) as unknown as V3;
        };
        spot.assign(flies(age as unknown as Float));
        const was = flies(age.sub(0.014).max(0) as Float).toVar(), away = eye(spot).toVar();
        const size = max(speed.w, away.mul(0.0015)).toVar(), run = spot.sub(was).toVar(), long = length(run).toVar();
        const toEye = normalize(cameraPosition.sub(spot)), along = select(long.greaterThan(1e-4), run.div(long.max(1e-4)), over), side = normalize(cross(along, toEye).add(right.mul(1e-3)));
        // As long as the way it flies while a film camera's shutter is open
        out.assign(mix(was, spot, up).add(along.mul(up.sub(0.5)).mul(2).mul(size)).add(side.mul(across.mul(2)).mul(size)));
        const cool = pow(share.oneMinus(), 1.4).mul(sin(age.mul(31).add(seed.mul(20))).mul(0.18).add(0.82));
        above.assign(own.xyz.mul(cool).mul(speed.w.div(size)).mul(size.mul(2.4).div(long.add(size.mul(1.6)))));
        way.x.assign(long.div(size));
      }).ElseIf(kind.greaterThan(DROPS + 0.5), () => {
        const calm = age.negate().mul(2).exp().oneMinus().div(2), blown = AIR.wind.mul(more.w).mul(age.sub(calm));
        const wide = speed.w.mul(mix(float(1), own.x, pow(share, 0.6))).toVar(), long = length(speed.xyz).toVar(), along = speed.xyz.div(long.max(1e-3)).toVar();
        spot.addAssign(more.xyz.mul(calm).add(vec3(blown.x, 0, blown.y)));
        const toEye = normalize(cameraPosition.sub(spot)).toVar(), side = normalize(cross(along, toEye).add(right.mul(1e-3)));
        // Seen from behind, its length shrinks to nothing, but not the hole that it has torn
        out.assign(spot.add(along.mul(up.sub(0.5)).mul(2).mul(long)).add(side.mul(across.mul(2)).mul(wide)).add(over.mul(up.sub(0.5)).mul(2).mul(wide).mul(smoothstep(0.7, 0.98, along.dot(toEye).abs()))));
        const sight = toEye.negate(), hides = LIGHT.mistShare(v3(cameraPosition), v3(spot)).oneMinus().toVar(), white = own.y.mul(hides).div(Math.PI).toVar();
        above.assign(v3(LIGHT.fill(v3(spot), vec3(0, 1, 0) as V3)).mul(1.2).add(v3(fireOn(v3(spot))).mul(0.3)).mul(white));
        sunny.assign(v3(LIGHT.sunlight).mul(LIGHT.sunShare(v3(spot))).mul(pow(max(sight.dot(LIGHT.sun), 0), 5).mul(1.6).add(0.55)).mul(white));
        // Metres along the whole trail, so that the next piece goes on where this one ends
        at.assign(vec4(across.mul(2), up.mul(2).sub(1), look.z.add(up.sub(0.5).mul(2).mul(long)), log2(eye(spot).mul(0.0012 * 0.055 * 256).max(1))));
        way.w.assign(hides);
        what.w.assign(own.z.mul(smoothstep(0, 0.05, share)).mul(pow(share.oneMinus(), 1.3)).mul(smoothstep(wide.mul(0.4), wide.mul(1.6), eye(spot))));
      }).ElseIf(kind.greaterThan(LEAF + 0.5), () => {
        // Air slows every drop until it falls no faster
        const sinks = float(9.8).div(drag), blown = AIR.wind.mul(more.w).mul(age.sub(slowed)), brakes = age.mul(drag).negate().exp();
        spot.addAssign(speed.xyz.mul(slowed).add(vec3(blown.x, sinks.mul(age.sub(slowed)).negate(), blown.y)));
        const moves = speed.xyz.mul(brakes).add(vec3(0, sinks.mul(brakes.oneMinus()).negate(), 0)).toVar(), pace = length(moves).toVar();
        const wide = speed.w.mul(mix(float(1), own.x, share)).toVar(), tall = wide.mul(1.3).add(pace.mul(0.06)).toVar();
        const toEye = normalize(cameraPosition.sub(spot)).toVar(), along = moves.div(pace.max(1e-3)).toVar(), side = normalize(cross(along, toEye).add(right.mul(1e-3)));
        out.assign(spot.add(side.mul(across).mul(wide)).add(along.mul(up.sub(0.5)).mul(tall)));
        const away = eye(spot).toVar(), white = LIGHT.mistShare(v3(cameraPosition), v3(spot)).oneMinus().toVar(), ahead = max(toEye.negate().dot(LIGHT.sun), 0), light = onWater(v3(spot), v3(more.xyz)).toVar(), lit = light.a;
        above.assign(light.rgb.mul(1.25).add(v3(LIGHT.sunlight).mul(lit).mul(pow(ahead, 5).mul(0.4).add(0.26))).mul(white));
        // Fifteen lanes side by side, in each one drop after another. A film camera sees each as long as its way in a fiftieth of a second. at.w: how much of a lane a pixel covers
        at.assign(vec4(across.mul(15), up.sub(0.5).mul(tall).div(wide.mul(0.1).add(pace.mul(0.032))), lit.mul(white), away.mul(0.0012).mul(15).div(wide)));
        way.w.assign(white);
        what.w.assign(own.w.mul(smoothstep(0, 0.1, share)).mul(smoothstep(1, 0.55, share)).mul(smoothstep(wide.mul(0.5), wide.mul(1.5), away)));
        way.xy.assign(vec2(across.mul(2), up.mul(2).sub(1)));
      });
      return select(alive, out, vec3(0, -1e5, 0));
    })() as unknown as V3;

    const sight = normalize(positionWorld.sub(cameraPosition)) as unknown as V3;
    /** The colours that the sun throws back out of drops, 42 degrees round the shadow of one's own head. */
    const apart = vec3(0.7385, 0.7475, 0.7585).add(sight.dot(LIGHT.sun)).div(0.0075), bow = v3(apart.mul(apart).negate().exp().mul(vec3(0.17, 0.12, 0.17)).mul(v3(LIGHT.sunlight)));

    const picture = Fn(() => {
      const kind = what.x, share = what.y, seed = what.z, light = vec4(0).toVar();
      const cell = vec2(at.x.mul(0.5).add(0.5), at.y).toVar() as unknown as V2;
      const level = clamp(at.w, 0, 4) as Float;
      If(kind.lessThan(FLAME + 0.5), () => {
        const other = select(fract(seed.mul(3.7)).greaterThan(0.5), cell.x.oneMinus(), cell.x);
        const read = film(flames, at.z as Float, vec2(other, cell.y) as unknown as V2, level).toVar();
        const gone = share.mul(select(share.greaterThan(0.001), float(1), float(0)));
        // The round foot of a flame that stands would show as a ball on one that flies
        const foot = select(share.greaterThan(0.001), smoothstep(0.04, 0.42, at.y), float(1));
        const thick = max(read.x.mul(read.x).sub(gone.mul(0.5)), 0).mul(gone.oneMinus()).mul(foot).mul(way.x).toVar(), hot = clamp(read.y.sub(gone.mul(0.35)), 0, 1).toVar();
        // Colours of glowing soot: dull red where it cools, gold where it is hottest, and never white
        const red = vec3(1, 0.12, 0.01), orange = vec3(1, 0.29, 0.035), gold = vec3(1, 0.47, 0.11);
        const colour = mix(mix(red, orange, smoothstep(0.2, 0.62, hot)), gold, smoothstep(0.6, 1, hot).mul(smoothstep(0.05, 0.6, thick)));
        // The heart above the wick is darker than its rim: there the vapour has not caught fire yet
        const heart = exp(at.x.mul(at.x).mul(-14).sub(at.y.sub(0.12).mul(at.y.sub(0.12)).mul(90))).mul(0.45).oneMinus();
        const cover = clamp(thick.mul(0.75).add(read.z.mul(0.12).mul(gone.oneMinus()).mul(way.x)), 0, 0.85);
        light.assign(vec4(colour.mul(pow(thick, 1.15).mul(1.1)).mul(hot.mul(hot).mul(1.15).add(0.12)).mul(heart).mul(FIERCE).mul(what.w), cover));
      }).ElseIf(kind.lessThan(SMOKE + 0.5), () => {
        const read = film(smoke, at.z as Float, cell, level).toVar();
        const tilt = read.xy.sub(0.5).mul(2).toVar(), open = read.z;
        // Up on the screen is not up in the world once a puff has turned, but its soft light from the sky hardly shows that
        const facing = clamp(tilt.x.mul(way.x).add(tilt.y.mul(way.y)).mul(1.5).add(open.mul(way.z.mul(-0.35).add(0.62))), 0, 1.3);
        const high = clamp(tilt.y.mul(0.9).add(0.5), 0, 1);
        const lit = mix(below, above, high).mul(select(what.z.lessThan(0), open.mul(0.75).add(0.25), open.mul(0.4).add(0.8))).add(sunny.mul(facing)); // light goes round in white water until it finds a way out
        // What is thin goes first
        const cover = clamp(read.w.sub(share.mul(share).mul(0.25)).div(share.mul(share).mul(0.25).oneMinus()), 0, 1).mul(what.w).mul(softly(1.2)).toVar();
        light.assign(vec4(lit.add(bow.mul(max(what.z, 0))).add(v3(LIGHT.haze(sight)).mul(way.w.oneMinus())).mul(cover), cover));
      }).ElseIf(kind.lessThan(EMBER + 0.5), () => {
        const long = way.x.mul(0.5).add(1), end = max(at.y.sub(0.5).abs().mul(2).mul(long).sub(long.sub(1)), 0), off = at.x.mul(at.x).add(end.mul(end));
        const spot = exp(off.mul(-5)).sub(0.0067).max(0);
        light.assign(vec4(above.mul(spot), 0));
      }).ElseIf(kind.greaterThan(DROPS + 0.5), () => {
        // Two pieces lie over each other everywhere, one coming and one going, and together they always cover the same
        const torn = texture(vapour(), vec2(at.z.mul(0.055).add(seed.mul(0.37)), at.x.mul(0.16).add(seed.mul(0.71)).add(share.mul(0.1)))).level(at.w as never).toVar(), fine = texture(vapour(), vec2(at.z.mul(0.21).add(seed), at.x.mul(0.3).add(seed.mul(1.7)))).level(at.w.add(1.9) as never).toVar();
        const off = at.x.add(torn.z.sub(0.5).mul(share.mul(1.6).add(0.35))), body = off.mul(off).oneMinus().max(0);
        const thick = clamp(body.mul(1.15).add(torn.x.mul(0.9).add(fine.x.mul(0.5)).sub(0.75).mul(share.mul(1.9).add(1.3))).sub(share.mul(0.75)), 0, 1).mul(smoothstep(1, 0.35, at.x.abs()));
        const cover = thick.mul(at.y.abs().oneMinus()).mul(what.w).mul(softly(0.8)).toVar();
        light.assign(vec4(above.add(sunny.mul(torn.w.mul(0.7).add(0.6))).add(v3(LIGHT.haze(sight)).mul(way.w.oneMinus())).mul(cover), cover));
      }).Else(() => {
        // Each lane has streaks of its own, at its own height
        const lane = floor(at.x), lot = fract(sin(lane.mul(12.99).add(seed.mul(78.2))).mul(437.5)).toVar(), high = at.y.add(lot.mul(7)).add(share.mul(lot.sub(0.5)).mul(5)), n = floor(high);
        const luck = fract(sin(lane.mul(39.3).add(n.mul(11.1)).add(seed.mul(27.7))).mul(917.3)).toVar(), x = fract(at.x).sub(luck.mul(0.6).add(0.2)), y = fract(high).sub(0.5).mul(2);
        const thin = luck.mul(luck).mul(0.16).add(0.07).toVar(), seenAs = max(thin, at.w).toVar();
        const streak = exp(x.mul(x).div(seenAs.mul(seenAs)).negate()).mul(thin.div(seenAs)).mul(pow(y.mul(y).oneMinus().max(0), 2)).mul(smoothstep(0.25, 0.6, fract(luck.mul(7.7))));
        const cover = clamp(streak.mul(what.w).mul(smoothstep(1, 0.35, length(way.xy))).mul(softly(0.4)), 0, 1).toVar();
        light.assign(vec4(above.add(bow.mul(at.z).mul(1.5)).add(v3(LIGHT.haze(sight)).mul(way.w.oneMinus())).mul(cover), cover));
      });
      return light;
    })() as unknown as V4;
    return [place, picture];
  }
}

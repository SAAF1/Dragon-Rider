import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import { Reach, type Actor } from '../characters/actor';
import type { Mood } from '../characters/expression';
import { Acting } from '../characters/acting';
import type { Collider } from '../physics/collider';
import { wrap } from '../physics/flightModel';
import { SUN } from '../rendering/sun';
import type { Director, Shot } from '../play/director';
import { closeUp, over, two, type Face } from './film';
import type { Hatchling } from './hatchling';
import type { Hero } from './hero';
import { ANSWER_FOR, type Answer, type Cue, type ShotName, type Talk } from './talk';

/** Somebody who can be seen, spoken to and filmed. */
export interface Party extends Face {
  /** As in names: several villagers share one. */
  readonly name: string;
  /** How big the head is beside a person's. */
  readonly size: number;
  readonly acting?: Acting;
}

/** How a scene wants its talk filmed. Everything may be left out. */
export interface Filming {
  /** The place where everybody can be seen: for the first picture and for `wide`. */
  wide?: Shot;
  /** The picture that this part of the talk opens with, if nobody directed one. */
  opening?: ShotName;
  /** Which side of those who talk the camera keeps to: a place on that side. */
  from?: THREE.Vector3;
  /** Pictures of its own, by the id of the line, such as 03a. */
  shots?: Readonly<Record<string, (cue: Cue) => Shot | undefined>>;
  /** What happens with a line, once, as its words begin. */
  acts?: Readonly<Record<string, (cue: Cue) => void>>;
  /** Strength of the lamp beside the camera that lights whoever is filmed. 0 for daylight. */
  lamp?: number;
  /** A light of the scene's own instead of that lamp, such as an egg that glows. */
  light?: () => { at: THREE.Vector3; strength: number; colour?: THREE.Color; size?: number };
  /** The scene goes on using the camera when nobody speaks any more. */
  hold?: boolean;
}

/** Vael's hide swallows light. */
const DARK = 2;
const UP = new THREE.Vector3(0, 1, 0);
const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
const contact = { distance: 0, x: 0, y: 0, z: 0 };
const { smoothstep } = THREE.MathUtils;
const headingTo = (from: THREE.Vector3, to: THREE.Vector3) => Math.atan2(to.x - from.x, to.z - from.z);

class KaelParty implements Party {
  readonly name = 'kael';
  readonly size = 1;
  readonly acting: Acting;
  private readonly head: THREE.Object3D;

  constructor(readonly hero: Hero) {
    const body = hero.figure.object;
    this.head = body.getObjectByName('head')!;
    this.acting = new Acting(body, hero.figure.expression, undefined, new Reach(body, 'R'), new Reach(body, 'L'));
  }

  get heading(): number { return this.hero.heading; }
  get face(): THREE.Vector3 {
    return this.head.getWorldPosition(new THREE.Vector3()).add(a.set(Math.sin(this.heading) * 0.08, 0.09, Math.cos(this.heading) * 0.08));
  }
}

class ActorParty implements Party {
  readonly size = 1;
  /** led: a scene turns this head by itself. */
  constructor(readonly name: string, readonly actor: Actor, readonly led = false) {}
  get acting(): Acting { return this.actor.acting; }
  get heading(): number { return this.actor.heading; }
  get face(): THREE.Vector3 { return this.actor.face; }
}

class VaelParty implements Party {
  readonly name = 'vael';
  constructor(readonly chick: Hatchling) {}
  get size(): number { return this.chick.headSize; }
  get heading(): number { return this.chick.heading; }
  get face(): THREE.Vector3 { return this.chick.face(new THREE.Vector3()); }
}

/** The face of whoever listens, by the mood of the words. */
const HEARS: Readonly<Record<Mood, readonly [Mood, number]>> = {
  calm: ['calm', 0.5], warm: ['warm', 0.6], amused: ['amused', 0.5], awed: ['awed', 0.4], proud: ['warm', 0.4], afraid: ['strained', 0.5], angry: ['strained', 0.65], grieving: ['grieving', 0.45], strained: ['strained', 0.35],
};

/** Everybody on stage while lines are spoken: who looks where and when, what hands do, how Vael answers, and what the camera sees. */
export class Performance {
  private readonly kael: KaelParty;
  private readonly vael: VaelParty;
  private people: ActorParty[] = [];
  private filming?: Filming | undefined;
  /** The camera's side of whoever talks, level and 1 long. */
  private readonly flank = new THREE.Vector3(1, 0, 0);
  private flanked = false;
  private seen = 0;
  private acted = 0;
  /** The talk has not shown a picture yet. */
  private first = true;
  private last?: ShotName;
  /** The lines that come next are to be filmed. */
  private asked = false;
  private cutIn = Infinity;
  private quiet = 0;
  /** When each of the others turns to whoever speaks, and what they do meanwhile. */
  private turns: { party: Party; at: number; to: THREE.Vector3 | (() => THREE.Vector3); then?: () => void }[] = [];
  private t = 0;
  /** The face of whoever spoke last. */
  private floor?: THREE.Vector3 | undefined;
  private answer?: { does: Answer; t: number; long: number } | undefined;
  /** What everybody looks at, so that eyes follow whoever moves. */
  private readonly eyes = new Map<Party, () => THREE.Vector3>();
  private readonly spoke = new Map<string, number>();

  /** The lamp of the present picture. */
  key?: { at: THREE.Vector3; strength: number; colour?: THREE.Color; size?: number } | undefined;

  constructor(hero: Hero, chick: Hatchling, private readonly director: Director, private readonly solids: Collider, private readonly egg: THREE.Object3D) {
    this.kael = new KaelParty(hero);
    this.vael = new VaelParty(chick);
  }

  /** The people of a scene besides Kael and Vael. */
  bring(actors: readonly { name: string; actor: Actor }[]): void {
    this.people = actors.map(({ name, actor }) => new ActorParty(name, actor));
    this.stop();
  }

  /** People who come and go with scenes of their own, and whose heads those scenes turn. */
  private guests: readonly ActorParty[] = [];
  invite(actors: readonly { name: string; actor: Actor }[]): void {
    this.guests = actors.map(({ name, actor }) => new ActorParty(name, actor, true));
  }

  private get visitors(): readonly ActorParty[] {
    return this.guests.filter(({ actor }) => actor.figure.object.visible);
  }

  /** Everyone who is there, by the names in content/copy.json. */
  get cast(): ReadonlySet<string> {
    const all = new Set(this.parties.map((p) => p.name));
    if (this.egg.visible && this.egg.position.distanceTo(this.kael.hero.position) < 4) all.add('egg');
    return all;
  }

  private get parties(): Party[] {
    const { hero } = this.kael;
    return [...(hero.object.visible && hero.mode === 'walk' ? [this.kael] : []), ...this.people, ...this.visitors, ...(this.vael.chick.shown ? [this.vael] : [])];
  }

  /** Film the talk that begins now. */
  film(filming: Filming = {}): void {
    // A film that goes on keeps its side of the people, and has shown them already
    if (!this.filming) { this.flanked = false; this.first = true; }
    this.filming = filming;
    this.asked = true;
    this.quiet = 0;
    this.kael.hero.still ??= 'idle';
  }

  /** New lines begin. Unless they are to be filmed as well, the player gets the camera back. */
  begins(): void {
    if (!this.asked && !this.filming?.hold) this.release();
    this.asked = false;
  }

  /** Give the camera back, over some seconds. */
  release(seconds = 0.9): void {
    if (!this.filming) return;
    this.filming = this.key = undefined;
    this.sharpen();
    this.director.release(seconds);
    if (this.kael.hero.still === 'idle') this.kael.hero.still = undefined;
  }

  /** Where whoever speaks to the village stands, for those who work nearby. */
  get heard(): THREE.Vector3 | undefined {
    return this.filming ? this.floor : undefined;
  }

  /** Vael is still on the way. */
  get busy(): boolean {
    return !!this.answer;
  }

  get filmed(): boolean {
    return !!this.filming;
  }

  /** Forget everything, when the stage is cleared. */
  stop(): void {
    this.filming = this.answer = this.key = this.floor = undefined;
    this.sharpen();
    this.turns = [];
    this.seen = this.acted = 0;
    this.eyes.clear();
    this.spoke.clear();
    this.cutIn = Infinity;
    this.kael.acting.rest();
    for (const { acting } of this.people) acting.rest();
  }

  /** Kael's own hand, led by a scene: where to, whether something lies on it, and how many degrees Kael leans over to get there. */
  hand(to: THREE.Vector3 | undefined, open = false, lean = 0): void {
    this.kael.acting.lean = lean;
    this.kael.acting.lead = to;
    this.kael.acting.open = open;
  }

  /** Somebody looks at something, until the next line. */
  look(name: string, at: THREE.Vector3 | (() => THREE.Vector3)): void {
    for (const party of this.parties) if (party.name === name) this.eyes.set(party, typeof at === 'function' ? at : () => at);
  }

  mood(name: string, mood: Acting['mood'], strength = 1): void {
    for (const { name: who, acting } of this.parties) if (who === name && acting) Object.assign(acting, { mood, strength });
  }

  /** The one who has a line, or is spoken to. Villagers take turns. */
  who(name: string, count = this.spoke.get(name) ?? 0): Party | undefined {
    const all = this.parties.filter((p) => p.name === name);
    return all[count % Math.max(all.length, 1)];
  }

  private place(target: string, from: Party): () => THREE.Vector3 {
    const party = this.who(target);
    if (party && party !== from) return () => party.face;
    const ahead = (turn: number, far: number, up: number) => () => {
      const { face } = from, h = from.heading + turn;
      return face.add(b.set(Math.sin(h) * far, up, Math.cos(h) * far));
    };
    if (target === 'egg') return () => this.egg.getWorldPosition(new THREE.Vector3()).add(b.set(0, 0.3, 0));
    if (target === 'sky') return ahead(0.2, 6, 4.5);
    if (target === 'down') return ahead(0.15, 1, -1.1);
    if (target === 'away') return ahead(1.1, 8, 0.2);
    return ahead(0, 6, -0.1);
  }

  /** Before the clips move on. */
  before(): void {
    this.kael.acting.undo();
  }

  /** After Kael has moved, and before anybody else does. */
  update(talk: Talk, dt: number, time: number): void {
    const { kael } = this, { cue } = talk;
    this.t += dt;
    if (cue && talk.count !== this.seen) {
      this.seen = talk.count;
      this.begin(cue);
    }
    if (cue && talk.part !== 'before' && this.acted !== talk.count) {
      this.acted = talk.count;
      this.speak(cue);
    }
    if (cue?.answer && talk.part === 'after' && !this.answer && talk.t <= dt * 1.5) {
      this.reply(cue.answer);
      // The picture goes to Vael, for as long as the answer takes
      if (this.filming && cue.who !== 'vael' && cue.after > 0.8) this.picture('vael', cue.who, 'vael');
    }
    for (const turn of this.turns) if (turn.at <= this.t) { this.eyes.set(turn.party, typeof turn.to === 'function' ? turn.to : () => turn.to as THREE.Vector3); turn.then?.(); }
    this.turns = this.turns.filter((turn) => turn.at > this.t);
    if (this.filming?.light) this.key = this.filming.light();
    if ((this.cutIn -= dt) <= 0) {
      this.cutIn = Infinity;
      if (cue) this.shoot(cue);
    }

    const led = this.visitors.length > 0;
    const line = talk.line, speaker = line && this.who(line.who, this.count(line));
    for (const party of this.parties) {
      const { acting } = party, look = this.eyes.get(party)?.();
      if (party === this.vael) {
        if (look && !led) this.vael.chick.watch = look;
        continue;
      }
      if (!acting) continue;
      acting.speaking = party === speaker ? talk.loud : 0;
      acting.line = party === speaker ? { text: line!.text, seconds: line!.spoken, at: talk.t } : undefined;
      if (party instanceof ActorParty && party.led) continue;
      if (acting.gaze) acting.gaze.at = look;
      // Kael's head is turned by Person, which knows more poses
      else if (!led && (this.spoke.size || look)) { acting.eyes = look; kael.hero.gaze = look; }
      if (party instanceof ActorParty) party.actor.speaking = party === speaker && acting.gesture === 'none' && line!.voice !== 'whisper';
    }
    // Kael's feet follow when the neck cannot
    const at = this.eyes.get(kael)?.(), { hero } = kael;
    if (at && !led && hero.still === 'idle') {
      const off = wrap(headingTo(hero.position, at) - hero.heading);
      if (Math.abs(off) > 0.75) hero.face(hero.heading + off, 1 - Math.exp(-3.4 * dt));
    }
    this.moveVael(dt);
    if (this.kaelActs) kael.acting.update(hero.heading, dt, time);

    this.quiet = talk.speaking ? 0 : this.quiet + dt;
    if (this.filming && !this.filming.hold && this.quiet > 0.25) this.release();
    // In the end everybody looks after their own business again
    if (!this.filming && this.quiet > 2.5 && this.eyes.size) this.eyes.clear();
  }

  private get kaelActs(): boolean {
    const { hero } = this.kael;
    return hero.object.visible && hero.mode === 'walk' && !hero.armed;
  }

  private count(cue: Cue): number {
    return (this.spoke.get(cue.who) ?? 1) - 1;
  }

  /** A cue comes up: the picture changes, and whoever speaks takes a breath. */
  private begin(cue: Cue): void {
    this.spoke.set(cue.who, (this.spoke.get(cue.who) ?? 0) + 1);
    // Cut on the breath before the words. When somebody is cut short, the ear is ahead of the eye
    this.cutIn = cue.overlap ? 0.28 : cue.before > 0.9 ? cue.before * 0.45 : 0;
    const speaker = this.who(cue.who, this.count(cue));
    if (!speaker) return;
    this.floor = speaker.face;
    this.eyes.set(speaker, this.place(cue.look, speaker));
    if (speaker.acting) { speaker.acting.mood = cue.mood; speaker.acting.strength = cue.strength; }
    // The others turn to whoever speaks a moment later, each in their own time
    let i = 0;
    for (const party of this.parties) {
      if (party === speaker) continue;
      const spokenTo = party.name === cue.to, late = cue.before + (spokenTo ? 0.22 : 0.4 + 0.23 * i++) + Math.random() * 0.2, { acting } = party;
      this.turns.push({ party, at: this.t + late, to: () => speaker.face });
      if (!cue.text || !acting) continue;
      const hard = cue.mood === 'angry' || cue.mood === 'grieving';
      // Something in the words lands: a look down or aside, a nod, and back
      const lands = this.t + cue.before + cue.spoken * (0.5 + Math.random() * 0.25), dice = Math.random();
      // ... and only then the face answers. Whoever is spoken to feels it more
      const count = this.seen, [mood, strength] = HEARS[cue.mood];
      this.turns.push({ party, at: lands, to: () => speaker.face, then: () => { if (this.seen === count) { acting.mood = mood; acting.strength = strength * (spokenTo ? 1 : 0.7); } } });
      if (spokenTo && hard) this.turns.push({ party, at: lands, to: this.place('down', party) }, { party, at: lands + 1.1, to: () => speaker.face });
      else if (spokenTo && dice < 0.45) this.turns.push({ party, at: lands, to: this.eyes.get(party) ?? (() => speaker.face), then: () => acting.make('nod') });
      else if (!spokenTo && dice < 0.6) {
        const heard = this.who(cue.to);
        if (heard && heard !== party) this.turns.push({ party, at: lands, to: () => heard.face }, { party, at: lands + 1.3, to: () => speaker.face });
      }
    }
  }

  /** The words begin. */
  private speak(cue: Cue): void {
    const speaker = this.who(cue.who, this.count(cue));
    this.filming?.acts?.[cue.id]?.(cue);
    const { acting } = speaker ?? {};
    if (!speaker || !acting) return;
    const target = this.place(cue.gesture === 'point' ? cue.look : cue.to, speaker)();
    acting.make(cue.gesture, target);
    if (cue.gesture === 'turn_away') this.eyes.set(speaker, this.fixed(speaker, 2));
    if (cue.gesture === 'step_in') this.step(speaker, target);
  }

  /** A place that stays where it is while the body turns to it. */
  private fixed(party: Party, turn: number): () => THREE.Vector3 {
    const h = party.heading + turn, at = party.face.add(b.set(Math.sin(h) * 5, -0.3, Math.cos(h) * 5));
    return () => at;
  }

  private step(party: Party, to: THREE.Vector3): void {
    if (!(party instanceof ActorParty)) return;
    const way = to.clone().sub(party.actor.at).setY(0), room = way.length() - 1.05;
    if (room > 0.15) party.actor.goal = { to: party.actor.at.clone().add(way.setLength(Math.min(room, 0.6))) };
  }

  /** Vael answers without words. */
  reply(does: Answer): void {
    const { chick } = this.vael;
    if (!chick.shown) return;
    const long = ANSWER_FOR[does];
    this.answer = { does, t: 0, long };
    const { at } = chick, kael = () => this.kael.face;
    if (does === 'chirp') audio.vael('chirp', at);
    if (does === 'huff') audio.vael('anger', at);
    if (does === 'tilt') audio.vael('question', at);
    if (does === 'nuzzle') audio.vael('joy', at);
    if (does === 'roar') audio.vael('roar', at);
    if (does === 'turn_away') this.eyes.set(this.vael, this.fixed(this.vael, 1.25));
    else if (does !== 'look') this.eyes.set(this.vael, kael);
    if (does === 'step_in' || does === 'nuzzle') {
      const to = this.kael.hero.position, gap = Math.hypot(to.x - at.x, to.z - at.z), want = chick.nose + (does === 'nuzzle' ? 0.05 : 0.6);
      if (gap > want + 0.05) chick.goal = at.clone().lerp(to, Math.min((gap - want) / gap, 1.4 * chick.size / gap + 0.1)).setY(at.y);
    }
  }

  private moveVael(dt: number): void {
    const { answer } = this, { wants } = this.vael.chick;
    if (!answer) return;
    const { does, long } = answer, t = answer.t += dt, live = smoothstep(t, 0, 0.2) * (1 - smoothstep(t, long - 0.3, long)), done = t >= long;
    if (does === 'chirp') { wants.gape = t < 0.5 ? 0.45 * live : 0; wants.tilt = 0.35 * live; }
    if (does === 'huff') { wants.gape = t > 0.15 && t < 0.5 ? 0.3 : 0; wants.shake = t > 0.1 && t < 0.45 ? 0.35 : 0; wants.peck = t > 0.1 && t < 0.4 ? 0.5 : 0; }
    if (does === 'tilt') wants.tilt = 0.9 * live;
    if (does === 'lower_head' || does === 'nuzzle') { wants.crouch = 0.6 * live; wants.tilt = does === 'nuzzle' ? 0.5 * live : 0; }
    if (does === 'shake') wants.shake = 0.7 * live;
    if (does === 'rise') wants.flutter = 0.55 * live;
    if (does === 'roar') { wants.gape = live; wants.flutter = live; }
    if (!done) return;
    wants.gape = wants.peck = wants.shake = wants.flutter = wants.tilt = 0;
    this.answer = undefined;
  }

  /** Choose the camera's side when a talk begins, and keep to it: whoever looks to the right goes on looking to the right. */
  private takeSide(s: Party, p: Party | undefined): void {
    if (this.flanked) return;
    this.flanked = true;
    const way = p ? b.copy(p.face).sub(s.face).setY(0) : b.set(Math.sin(s.heading), 0, Math.cos(s.heading));
    this.flank.crossVectors(way, UP).normalize();
    const middle = p ? s.face.add(p.face).multiplyScalar(0.5) : s.face, from = this.filming?.from;
    // Where there is room, and never with the sun behind the camera
    const worth = (side: 1 | -1) => this.free(middle, middle.clone().addScaledVector(this.flank, 3.4 * side), []) - 0.35 * side * this.flank.dot(SUN.direction.value);
    const other = from ? this.flank.dot(c.copy(from).sub(middle)) < 0 : worth(1) < worth(-1);
    if (other) this.flank.negate();
  }

  /** How much of the way from a face to the camera is clear, 0 to 1. Whoever stands in the way counts as a wall. */
  private free(face: THREE.Vector3, eye: THREE.Vector3, others: readonly Party[]): number {
    let clear = this.solids.sweep(face, eye, 0.16);
    // Rock and timber are only felt from outside: a camera that already stands in one sees a clear way
    if (this.solids.nearest(eye, 0.5, contact) && contact.distance < 0.2) clear = Math.min(clear, 0.5);
    const way = c.copy(eye).sub(face), long = way.length();
    way.normalize();
    for (const other of others) {
      const to = a.copy(other.face).sub(face), along = to.dot(way), wide = 0.34 * Math.max(other.size, 1);
      if (along < 0.25 || along > long + wide) continue;
      if (to.addScaledVector(way, -along).setY(Math.max(Math.abs(to.y) - 0.5, 0)).length() < wide) clear = Math.min(clear, along / long);
    }
    return clear;
  }

  /** Head and shoulders, from the first of several places that has nothing in the way. */
  private portrait(s: Party, toward: number, angle: number, distance: number, fov: number, low = 0, drop = 0.13): Shot {
    const right = Math.sign(this.flank.x * -Math.cos(toward) + this.flank.z * Math.sin(toward)) || 1, others = this.parties.filter((p) => p !== s);
    const face = s.face;
    let best: Shot | undefined, most = -1;
    for (const [turn, near] of [[angle, 1], [angle * 0.6, 1], [angle * 1.5, 1], [angle, 0.75], [angle * 0.35, 0.85], [-angle * 0.4, 1], [-angle, 1]] as const) {
      const shot = closeUp({ face, heading: toward }, right * turn, distance * near * s.size, { fov, low, drop });
      const eye = (shot.from as (t: number) => THREE.Vector3)(0), clear = this.free(face, eye, others);
      if (clear > most + 0.02) [best, most] = [shot, clear];
      if (clear >= 0.999) break;
    }
    // It keeps up with a head that moves, a little late, like a hand that follows
    const { at } = best!, start = face.clone();
    return { ...best!, at: () => (at as THREE.Vector3).clone().addScaledVector(s.face.sub(start), 0.85), lag: 5 };
  }

  private shoot(cue: Cue): void {
    const { filming } = this;
    if (!filming) return;
    const own = filming.shots?.[cue.id]?.(cue);
    const s = this.who(cue.on, cue.on === cue.who ? this.count(cue) : undefined) ?? this.who(cue.who);
    // The one across from whoever is in the picture
    const p = cue.on === cue.who ? this.who(cue.to) : this.who(cue.who, this.count(cue));
    if (own && s) this.sharpen(s);
    if (own) this.director.show(s ? this.light(own, s, this.facing(s, p)) : own);
    else if (s) this.compose(s, p, !cue.opening ? cue.shot : filming.opening ?? (!this.first ? this.last === 'face' ? 'close' : 'face' : filming.wide ? 'wide' : cue.shot));
    this.first = false;
  }

  /** Only whoever the picture is about is drawn at their finest: nobody counts the buttons on the others. */
  private sharpen(s?: Party): void {
    this.kael.hero.figure.finest = s && s !== this.kael ? 1 : 0;
    this.kael.hero.figure.filmed = !!s;
    for (const party of this.people) Object.assign(party.actor.figure, { finest: s && s !== party ? 1 : 0, filmed: !!s });
    const { chick } = this.vael;
    if (chick.shown) chick.detail(!s ? 1 : s === this.vael ? (this.people.length ? 1 : 0) : chick.size > 0.5 ? 2 : 1);
  }

  /** Film somebody without a word being said. to: whom they have in front of them. */
  picture(on: string, to: string | undefined, shot: ShotName): void {
    const s = this.who(on), p = to === undefined ? undefined : this.who(to);
    if (s) this.compose(s, p, shot);
  }

  private facing(s: Party, p: Party | undefined): number {
    const eyes = this.eyes.get(s)?.(), { face } = s;
    return p && p !== s ? headingTo(face, p.face) : eyes ? headingTo(face, eyes) : s.heading;
  }

  /** The lamp stands on the side to which the face looks, well away from the camera, so that it models the face instead of flattening it. */
  private light(shot: Shot, s: Party, toward: number): Shot {
    const eye = typeof shot.from === 'function' ? shot.from(0) : shot.from, { face } = s, seen = headingTo(face, eye), side = seen + (wrap(toward - seen) < 0 ? -1.2 : 1.2), far = 1.9 * Math.max(s.size, 0.6);
    this.key = { at: face.clone().add(b.set(Math.sin(side) * far, 0.75 * Math.max(s.size, 0.5), Math.cos(side) * far)), strength: (this.filming?.lamp ?? 1.5) * Math.max(s.size, 0.7) ** 2 * (s === this.vael ? DARK : 1) };
    return shot;
  }

  private compose(s: Party, other: Party | undefined, name: ShotName): void {
    const p = other === s ? undefined : other, { face } = s, toward = this.facing(s, p), sight = (eye: THREE.Vector3, at: THREE.Vector3) => this.solids.sweep(at, eye, 0.3);
    this.takeSide(s, p);
    this.last = name;
    this.sharpen(s);
    const show = (): Shot => {
      switch (name) {
        case 'wide': return this.filming?.wide ?? two(this.parties, this.flank, 44, 0.7, sight);
        case 'two': if (p) return two([s, p], this.flank, 36, 0, sight); break;
        case 'over_shoulder': if (p && s.size < 3 && p.name !== 'vael') {
          const near = { face: p.face, heading: p.heading }, way = b.copy(face).sub(near.face).setY(0).normalize(), across = c.crossVectors(way, UP);
          // The further away, the longer the lens
          const shot = over(near, { face, heading: s.heading }, across.dot(this.flank) > 0 ? 1 : -1, THREE.MathUtils.clamp(88 / (face.distanceTo(near.face) + 1.15), 22, 32));
          if (this.free(face, shot.from as THREE.Vector3, this.parties.filter((o) => o !== s && o !== p)) > 0.99) return shot;
        } break;
        // Eyes on the upper third. Whoever looks down at somebody small is seen from further down, or the brow hides the eyes
        case 'face': return this.portrait(s, toward, 0.42, 1.45, 24, p && s.size <= 1 ? THREE.MathUtils.clamp((p.face.y - face.y) * 0.75, -0.5, 0) : 0, 0.18);
        case 'vael': return this.portrait(s, toward, 0.7, 2, 32, -0.12);
        default:
      }
      return this.portrait(s, toward, 0.6, 1.75, 28);
    };
    this.director.show(this.light(show(), s, toward));
  }
}

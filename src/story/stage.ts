import * as THREE from 'three/webgpu';
import { Sounds } from '../audio/sounds';
import type { CopyKey } from '../core/copy';
import type { Dragon } from '../dragon/dragon';
import type { Collider } from '../physics/collider';
import type { FlightState, Pilot, Vec3 } from '../physics/flightModel';
import { idleFeet, type FootWish } from '../play/controls';
import { FOOT_NEAR } from '../play/footCamera';
import { gatherSolids } from '../play/session';
import type { Atmosphere } from '../rendering/atmosphere';
import type { LookName } from '../rendering/looks';
import type { Mark, StoryHud } from '../ui/storyHud';
import { driedFish, Egg, loadGlider, loadPerson, riggingPack, Torch, type Figure } from './figures';
import { Hatchling } from './hatchling';
import { Hero } from './hero';
import { FIGHT, LynxFight } from './lynxFight';
import { LynxPack } from './lynxPack';
import { DECK, GROTTO, LEDGE, NEST_AT, SHELTER, UPDRAFTS } from './places';
import { KAEL_OUTFIT, VILLAGER_OUTFIT } from './puppet';
import { buildGrotto, buildLedge, solidsIn, sowGrotto, sowLedge, Sparks, updraftColumns, type Set } from './sets';

export interface StageParts {
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  atmosphere: Atmosphere;
  vael: Dragon;
  world: THREE.Object3D;
  lamps: Lamps;
}

/** One light for the glow of moss and egg, one for the torch. */
export interface Lamps { glow: THREE.PointLight; fire: THREE.PointLight }
/** Put these in the scene before its first frame and leave them there, dark: every shader is rebuilt when the number of lights changes. */
export const makeLamps = (): Lamps => ({ glow: new THREE.PointLight(0x49d8d0, 0, 26, 1.6), fire: new THREE.PointLight(0xff9a4a, 0, 18, 1.6) });

const ORANGE = new THREE.Color(3, 1.1, 0.25), BLUE = new THREE.Color(0.12, 0.6, 3.2);
const NO_LINES: readonly CopyKey[] = [];
/** The hum can be heard this far away. */
const HEARD = 420;
/** Moments of a torch swing at which the flame hits, in seconds after the press. */
const STRIKES = [0.14, 0.24];

const v = new THREE.Vector3(), way = new THREE.Vector3();

/** The cast, the sets and everything that scenes can ask of them. Built once, the first time the story starts. */
export class Stage {
  readonly root = new THREE.Group();
  readonly sounds = new Sounds();
  readonly sparks = new Sparks();
  readonly chick: Hatchling;
  /** What the player pressed in this step of the game. */
  feet: FootWish = idleFeet();
  time = 0;
  hud!: StoryHud;
  fight?: LynxFight;
  /** Where the hum comes from. */
  hum?: THREE.Vector3;
  fishAt?: THREE.Vector3;
  private strikes: number[] = [];
  private beat = 0;
  private inUpdraft = false;
  private flare = 0;
  /** How loud the hum and the wind are. */
  private loud: [number, number] = [0, 0];
  private readonly columns = updraftColumns(UPDRAFTS);
  private readonly trail: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicNodeMaterial>;
  private readonly glow: THREE.PointLight;
  private readonly fire: THREE.PointLight;

  static async load(parts: StageParts, calm: boolean): Promise<Stage> {
    const [ledge, grotto, kael, villager, glider, egg, pack] = await Promise.all([
      buildLedge(LEDGE), buildGrotto(GROTTO), loadPerson('kael', KAEL_OUTFIT), loadPerson('villager_a', VILLAGER_OUTFIT), loadGlider(), Egg.load(), LynxPack.load(),
    ]);
    const solids = gatherSolids(parts.world, [...solidsIn(ledge), ...solidsIn(grotto)]);
    sowLedge(ledge, solids);
    sowGrotto(grotto, solids);
    return new Stage(parts, solids, ledge, grotto, new Hero(parts.camera, solids, kael, glider, calm), villager, egg, pack);
  }

  readonly torch = new Torch();
  readonly bundle = riggingPack();
  readonly fish = driedFish();

  private constructor(
    private readonly parts: StageParts, readonly solids: Collider, readonly ledge: Set, readonly grotto: Set, readonly hero: Hero,
    readonly villager: Figure, readonly egg: Egg, private readonly lynxes: LynxPack,
  ) {
    this.chick = new Hatchling(parts.vael);
    ({ glow: this.glow, fire: this.fire } = parts.lamps);
    const ring = new THREE.RingGeometry(0.7, 2.7, 26, 1, 0, 1.5).rotateX(-Math.PI / 2);
    this.trail = new THREE.Mesh(ring, new THREE.MeshBasicNodeMaterial({ color: 0xff8a30, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.trail.frustumCulled = false;
    this.root.add(
      ledge.object, grotto.object, hero.object, villager.object, egg, lynxes.object, this.torch, this.bundle, this.fish, this.sparks, this.columns.object, this.trail,
    );
    hero.on.opened = () => this.sounds.play('open');
    hero.on.landed = () => this.sounds.play('thud');
    hero.on.hooked = () => this.sounds.play('hook');
    this.root.visible = false;
    parts.scene.add(this.root);
  }

  /** Take over the picture from the title screen, or give it back. */
  setActive(active: boolean): void {
    this.root.visible = active;
    this.sounds.setActive(active);
    const { camera, world } = this.parts;
    camera.near = active ? FOOT_NEAR : 1;
    camera.updateProjectionMatrix();
    if (active) return;
    world.visible = true;
    this.fight = undefined;
    this.glow.intensity = this.fire.intensity = 0;
    this.chick.hide();
    this.sounds.levels(0, 0);
  }

  /** Set the light, and show either the open world or the closed grotto. towards is where the look's own view would point. */
  light(look: LookName, towards: number, exposure = 1): void {
    const eye = new THREE.PerspectiveCamera();
    eye.rotation.y = towards + Math.PI;
    eye.updateMatrixWorld();
    this.parts.atmosphere.apply(look, eye);
    this.parts.renderer.toneMappingExposure *= exposure;
  }

  /** Clear the stage for a scene: nothing on it but Kael. */
  clear(place: 'world' | 'grotto'): void {
    const outside = place === 'world';
    this.parts.world.visible = this.ledge.object.visible = outside;
    this.grotto.object.visible = !outside;
    this.columns.object.visible = this.villager.object.visible = this.torch.visible = this.bundle.visible = this.fish.visible = false;
    this.fight = undefined;
    this.fishAt = this.warm = undefined;
    this.strikes = [];
    this.flare = 0;
    this.chick.hide();
    this.egg.reset();
    this.egg.visible = true;
    this.hero.thermals = [];
    this.root.attach(this.torch);
    this.setGlow(outside ? LEDGE.at(24, 3.4, -1) : GROTTO.at(0, 3.2, -2.5), outside ? 40 : 16);
    this.hum = undefined;
  }

  /** Soft warm light on the hatching. The torch uses the same lamp. */
  warm?: { at: THREE.Vector3; strength: number };

  setGlow(at: THREE.Vector3, strength: number): void {
    this.glow.position.copy(at);
    this.glow.intensity = strength;
  }

  /** The villager and the updrafts of the first scene. */
  dressDeck(): void {
    this.columns.object.visible = this.villager.object.visible = true;
    this.villager.object.position.copy(this.ground(DECK.villager));
    this.villager.object.rotation.y = DECK.villagerTurn;
    this.hero.thermals = [...UPDRAFTS, SHELTER];
  }

  putEgg(at: THREE.Vector3): void {
    this.egg.position.copy(at);
    this.hum = at.clone().setY(at.y + 0.4);
  }

  /** Lay the torch down beside the pack, or put it in Kael's hand. */
  putTorch(at?: THREE.Vector3): void {
    this.torch.visible = true;
    this.hero.armed = !at;
    if (at) {
      this.root.add(this.torch);
      this.torch.position.copy(at);
      this.torch.rotation.set(0.35, 0, 0.5);
    } else {
      this.hero.figure.hand.add(this.torch);
      this.torch.position.set(0, 0, 0);
      this.torch.rotation.set(2.15, 0, 0);
    }
  }

  /** The solid ground below a point. */
  ground(at: THREE.Vector3): THREE.Vector3 {
    const from = { x: at.x, y: at.y + 1, z: at.z }, to = { x: at.x, y: at.y - 3, z: at.z };
    const share = this.solids.sweep(from, to, 0.05);
    return at.clone().setY(share < 1 ? from.y - 4 * share - 0.05 : at.y);
  }

  say(lines: readonly CopyKey[] = NO_LINES): void {
    this.hud.say(lines);
  }

  near(p: Vec3, reach: number): boolean {
    const { x, y, z } = this.hero.position;
    return Math.hypot(p.x - x, p.y - y, p.z - z) < reach;
  }

  /** Kael reaches for something close by. */
  used(p: Vec3, reach: number): boolean {
    return this.hero.mode === 'walk' && this.feet.use && this.near(p, reach);
  }

  startFight(): void {
    this.strikes = [];
    this.fight = new LynxFight(NEST_AT, LAIRS, {
      crouched: () => this.sounds.play('growl'),
      jostled: () => {
        this.egg.shake(1);
        this.sounds.play('crack');
        this.static(26);
      },
      knocked: (lynx) => {
        this.hero.knock(LEDGE.at(lynx.x, 0, lynx.z));
        this.sounds.play('thud');
      },
      hit: () => this.sounds.play('hiss'),
      fled: () => this.sounds.play('hiss'),
    });
  }

  /** Blue static from the egg. */
  static(n: number): void {
    v.copy(this.egg.position);
    v.y += 0.55;
    this.sparks.throw(n, v, way.set(0, 1.4, 0), 2.2, BLUE, 0.5, 0.022);
  }

  spark(at: THREE.Vector3, n: number, spread: number): void {
    this.sparks.throw(n, at, way.set(0, 0.6, 0), spread, BLUE, 0.6, 0.026);
  }

  /** Runs once per step of the game. Kael and the camera move first, then everything around them. */
  update(dt: number, time: number, feet: FootWish, pilot: Pilot | undefined): void {
    this.time = time;
    this.feet = feet;
    const { hero, egg } = this;
    if (hero.armed) this.useTorch(dt);
    hero.camera.attend = this.fight && this.worry();
    hero.update(dt, time, feet, pilot);
    if (this.fight) {
      const at = LEDGE.local(hero.position, v);
      this.fight.update(dt, { x: at.x, z: at.z });
      if (this.fight.pack.some((l) => l.mood !== 'wait' && l.mood !== 'gone' && Math.hypot(l.x - NEST_AT.x, l.z - NEST_AT.z) < 3)) {
        egg.shake(0.25);
        if (Math.random() < dt * 5) this.static(4);
      }
    }

    const up = hero.lift > (this.inUpdraft ? 0.2 : 0.35);
    if (up && !this.inUpdraft) this.hud.tell('hud.thermal_detected');
    this.inUpdraft = up;

    const away = this.hum ? hero.position.distanceTo(this.hum) : HEARD;
    // The pulse quickens as Kael comes near
    this.beat += dt * THREE.MathUtils.lerp(2.3, 0.55, THREE.MathUtils.smoothstep(away, 1.2, 14));
    egg.update(dt, this.beat, THREE.MathUtils.lerp(1.5, 0.7, THREE.MathUtils.smoothstep(away, 2, 16)), time);
    const pulse = 0.45 + 0.55 * Math.max(0, Math.sin(this.beat * Math.PI * 2)) ** 2;
    const speed = hero.flight?.state.airspeed ?? 0;
    this.loud = [this.hum ? Math.max(0, 1 - away / HEARD) ** 1.6 * pulse : 0, Math.min(speed / 22, 1) ** 2];
    this.chick.update(dt, time);
    this.sparks.update(dt);
    if (this.fishAt) this.fish.position.copy(this.fishAt);
    this.fish.visible = !!this.fishAt;
    this.villager.show({ act: 'idle', progress: 0, time: time + 2, armed: false }, dt);
  }

  /** Where the camera should look in the fight: at a lynx about to jump, or else over Kael at the egg's nearest hunter. */
  private worry(): number | undefined {
    const at = LEDGE.local(this.hero.position, new THREE.Vector3());
    const pack = this.fight!.pack.filter((l) => l.mood !== 'wait' && l.mood !== 'gone' && l.mood !== 'flee');
    const rank = (m: string) => (m === 'lunge' ? 0 : m === 'crouch' ? 1 : m === 'recover' ? 2 : 3);
    const lynx = pack.sort((a, b) => rank(a.mood) - rank(b.mood) || Math.hypot(a.x - at.x, a.z - at.z) - Math.hypot(b.x - at.x, b.z - at.z))[0];
    return lynx && Math.atan2(lynx.x - at.x, lynx.z - at.z) + LEDGE.turn;
  }

  private useTorch(dt: number): void {
    const { hero, fight, feet, torch } = this;
    torch.update(dt, this.time);
    this.flare = Math.max(0, this.flare - dt * 2.6);
    const at = LEDGE.local(hero.position, new THREE.Vector3());
    const facing = () => hero.heading - LEDGE.turn;
    if (fight && hero.mode === 'walk' && !hero.still && hero.stunned <= 0) {
      if (feet.tool && fight.swing()) {
        hero.face(fight.aimFrom(at, facing()) + LEDGE.turn);
        hero.swinging = 0;
        this.strikes = [...STRIKES];
        torch.flare.value = 1;
        this.sounds.play('swing');
      } else if (feet.burst && fight.charge >= 1) {
        hero.face(fight.aimFrom(at, facing(), FIGHT.burst.reach) + LEDGE.turn);
        hero.swinging = 0.1;
        fight.burst(at, facing());
        torch.flare.value = 2.2;
        this.flare = 1;
        this.sounds.play('burst');
        for (const turn of [-0.6, -0.3, 0, 0.3, 0.6]) {
          const a = hero.heading + turn;
          v.copy(hero.position).add(way.set(Math.sin(a) * 0.7, 1.2, Math.cos(a) * 0.7));
          this.sparks.throw(24, v, way.set(Math.sin(a) * 9, 1.6, Math.cos(a) * 9), 2.4, ORANGE, 0.75, 0.05);
        }
      }
    }
    if (hero.swinging > 0.5) this.strikes = [];
    while (fight && this.strikes.length && hero.swinging >= this.strikes[0]!) {
      this.strikes.shift();
      if (!fight.strike(at, facing())) continue;
      this.flare = Math.max(this.flare, 0.6);
      v.copy(hero.position).add(way.set(Math.sin(hero.heading) * 1.7, 0.9, Math.cos(hero.heading) * 1.7));
      this.sparks.throw(34, v, way.set(0, 1.5, 0), 3, ORANGE, 0.5, 0.035);
    }
    const swept = THREE.MathUtils.clamp((hero.swinging - 0.08) / 0.26, 0, 1);
    this.trail.visible = swept > 0 && hero.swinging < 0.42;
    this.trail.material.opacity = 0.5 * (1 - THREE.MathUtils.smoothstep(hero.swinging, 0.2, 0.42));
    this.trail.position.copy(hero.position).setY(hero.position.y + 1.05);
    // The ring's first edge lies along +x; the sweep goes from Kael's left to the right
    this.trail.rotation.y = hero.heading - Math.PI / 2 + 0.75 - 1.5 * swept;
  }

  /** The parts of the picture that only need doing once per frame. */
  draw(): void {
    this.sounds.levels(...this.loud);
    const { hero, torch, fire } = this;
    this.columns.update(this.time);
    this.grotto.update(this.time);
    this.lynxes.update(this.fight, LEDGE, this.parts.camera, this.time);
    if (torch.visible) {
      torch.updateWorldMatrix(true, false);
      fire.position.set(0, 0.8, 0).applyMatrix4(torch.matrixWorld);
      fire.intensity = 26 + Math.sin(this.time * 17) * 2.5 + Math.sin(this.time * 29) * 1.8 + this.flare * 90;
    } else {
      fire.intensity = this.warm?.strength ?? 0;
      if (this.warm) fire.position.copy(this.warm.at);
    }
    if (!hero.armed) this.trail.visible = false;
  }

  /** Warnings over lynx that are about to jump. */
  dangers(): Mark[] {
    return (this.fight?.pack ?? []).filter((l) => l.mood === 'crouch' || l.mood === 'lunge').map((l) => ({ at: LEDGE.at(l.x, 1.75, l.z), kind: 'danger' as const }));
  }

  /** Metres of free space round a point, up to 3, for tests. */
  clearance(p: Vec3): number {
    const contact = { distance: 3, x: 0, y: 0, z: 0 };
    return this.solids.nearest(p, 3, contact) ? contact.distance : 3;
  }

  get flying(): FlightState | undefined {
    return this.hero.flight?.state;
  }
}

/** Where the lynx come down the wall and go up again, in the ledge's own metres. */
const LAIRS = [{ x: 14.5, z: -1.5 }, { x: 25, z: -8 }, { x: 37.5, z: -6.5 }];


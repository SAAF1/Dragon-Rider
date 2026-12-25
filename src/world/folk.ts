import * as THREE from 'three/webgpu';
import type { Work } from '../core/slices';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { dot, mix, saturate, select, smoothstep, texture, vec3 } from 'three/tsl';
import { personMaterial } from '../characters/skin';
import { HERO_LAYER } from '../rendering/atmosphere';
import { mergePieces, placed, type Kit } from './architecture';
import { loadAsset } from './assets';
import { Bones, Herd, type Extra, type Member, type Own, posed } from './herd';
import { rng } from './noise';

type Side = readonly ['L' | 'R', 1 | -1];
const SIDES: readonly Side[] = [['L', 1], ['R', -1]];
const wave = (t: number, times = 1, shift = 0) => Math.sin((t * times + shift) * Math.PI * 2);

/** Down onto a seat 47 cm high, feet flat in front. */
function seated(b: Bones): void {
  b.get('hips').position.y -= 0.42;
  for (const [s, x] of SIDES) {
    b.aim(`thigh_${s}`, 0.22 * x, -0.02, 1);
    b.aim(`shin_${s}`, 0.04 * x, -1, 0.06);
    b.aim(`foot_${s}`, 0.12 * x, -0.42, 0.9);
  }
}
function arms(b: Bones, upper: readonly [number, number, number], fore: readonly [number, number, number]): void {
  for (const [s, x] of SIDES) {
    b.aim(`upper_arm_${s}`, upper[0] * x, upper[1], upper[2]);
    b.aim(`forearm_${s}`, fore[0] * x, fore[1], fore[2]);
  }
}
const carrying = (b: Bones) => arms(b, [0.16, -0.9, 0.3], [-0.06, 0.02, 1]);

/** What villagers can do besides the clips that they came with. */
const EXTRAS: Record<string, Extra> = {
  look_up: { from: 'idle', bend: (b) => { b.turn('spine_03', -9); b.turn('neck', -20); b.turn('head', -16); } },
  lean: {
    from: 'idle',
    bend: (b, t) => {
      b.get('hips').position.z -= 0.13;
      b.turn('spine_01', 20); b.turn('spine_02', 15); b.turn('spine_03', 6);
      b.turn('neck', -14); b.turn('head', -8 + 3 * wave(t), 22 * wave(t, 1, 0.2));
      arms(b, [0.3, -0.72, 0.66], [-0.86, 0.02, 0.42]);
    },
  },
  carry: { from: 'walk', bend: carrying },
  carry_still: { from: 'idle', bend: carrying },
  bucket: { from: 'walk', bend: (b) => { b.aim('upper_arm_R', -0.2, -1, 0); b.aim('forearm_R', -0.06, -1, 0.1); b.turn('spine_02', 0, 0, 4); } },
  sit: { from: 'idle', bend: (b) => { seated(b); b.turn('spine_01', 10); arms(b, [0.25, -0.9, 0.35], [-0.2, -0.32, 0.92]); } },
  sit_talk: { from: 'talk', bend: seated },
  mend: {
    from: 'idle', seconds: 4,
    bend: (b, t) => {
      seated(b);
      b.turn('spine_01', 14); b.turn('spine_03', 12); b.turn('neck', 16); b.turn('head', 10, 5 * wave(t));
      const pull = Math.max(0, wave(t, 2));
      b.aim('upper_arm_L', 0.28, -0.88, 0.4); b.aim('forearm_L', -0.55, 0.05, 0.84);
      b.aim('upper_arm_R', -0.32 - 0.25 * pull, -0.86 + 0.2 * pull, 0.4); b.aim('forearm_R', 0.6 - 0.75 * pull, 0.08 + 0.4 * pull, 0.8);
    },
  },
  /** A hand over the eyes, out to sea and slowly round. */
  lookout: {
    from: 'idle', seconds: 7,
    bend: (b, t) => {
      b.turn('spine_02', -3, 10 * wave(t)); b.turn('neck', 2, 9 * wave(t, 1, 0.04)); b.turn('head', -2, 13 * wave(t, 1, 0.07));
      b.aim('upper_arm_R', -0.62, 0.28, 0.74); b.aim('forearm_R', 0.86, 0.50, 0.02);
      b.aim('upper_arm_L', 0.42, -0.9, -0.1); b.aim('forearm_L', -0.55, -0.62, 0.52);
    },
  },
  /** Fishing over the edge: both hands on the rod, a lift of it now and then. */
  angle: {
    from: 'idle', seconds: 6,
    bend: (b, t) => {
      const lift = Math.max(0, wave(t, 1)) ** 3;
      b.turn('spine_01', 5 - 5 * lift); b.turn('neck', 12); b.turn('head', 9, 6 * wave(t, 1, 0.3));
      b.aim('upper_arm_R', -0.16, -0.95, -0.22 + 0.2 * lift); b.aim('forearm_R', 0.70, 0.02 + 0.3 * lift, 0.70);
      b.aim('upper_arm_L', -0.05, -0.62, 0.78 + 0.1 * lift); b.aim('forearm_L', -0.42, 0.22 + 0.4 * lift, 0.88);
    },
  },
  gut: {
    from: 'idle', seconds: 3,
    bend: (b, t) => {
      b.get('hips').position.z -= 0.08;
      b.turn('spine_01', 16); b.turn('spine_02', 12); b.turn('neck', 16); b.turn('head', 8);
      const saw = wave(t, 3) * 0.5 + 0.5;
      b.aim('upper_arm_L', 0.3, -0.85, 0.42); b.aim('forearm_L', -0.35, -0.12, 0.92);
      b.aim('upper_arm_R', -0.35, -0.85, 0.5 - 0.35 * saw); b.aim('forearm_R', 0.3, -0.12, 0.92);
    },
  },
};

/** Sun-bleached wool, by the plants that dyed it. Multiplies the colours of the model. */
const DYES = [[1.12, 1.06, 0.95], [1.2, 0.74, 0.64], [0.72, 0.88, 1.12], [0.66, 0.61, 0.57], [0.86, 0.98, 0.74], [1.24, 1.02, 0.68], [0.9, 0.8, 0.9]] as const;

/** Hair and beards: black, dark brown, brown, red, fair, grey and white. Multiplies the grey of the model's own. */
const HAIR = [[0.42, 0.38, 0.36], [0.72, 0.52, 0.38], [1.05, 0.72, 0.48], [1.7, 0.78, 0.38], [2.1, 1.55, 0.92], [1.45, 1.45, 1.45], [2.5, 2.45, 2.35]] as const;

/** Riders wear leather, in blacks, browns and the academy's blue. */
export const RIDERS = [[0.62, 0.72, 0.98], [0.95, 0.78, 0.62], [0.52, 0.52, 0.55], [0.8, 0.86, 1.05], [1.1, 0.72, 0.6]] as const;

/** Someone's work or rest: a place, which way they face, what they do there and with what. */
export interface Post {
  at: THREE.Vector3;
  heading: number;
  clip: string;
  rate?: number;
  /** Things in their hands. */
  holds?: 'mallet' | 'rod';
}
/** The way that somebody walks to and fro, over the ground of the deck, and what they carry. */
export interface Round {
  way: THREE.Vector3[];
  holds?: 'crate' | 'bucket' | 'basket';
  /** Seconds that they stand at either end. */
  rest: number;
}

interface Model { name: string; model: Awaited<ReturnType<typeof loadAsset>> }
interface Person { body: Member; herd: Herd; seed: number; post?: Post; round?: Round; along: number; back: boolean; wait: number; startled: number; hiding?: THREE.Vector3; hid: boolean; hears: number; /** Seconds since the raid began. */ alarmed: number; /** Where they let go of what they carried. */ dropped?: THREE.Vector3; turned: number }

/** Sizes of what is carried, against those of the scanned models. */
const HELD = { rod: 1, crate: 0.62, basket: 0.85, bucket: 0.9, mallet: 1 } as const;
const tipped = new THREE.Euler();
const v = new THREE.Vector3(), matrix = new THREE.Matrix4(), other = new THREE.Matrix4();
const turnTo = (from: number, to: number, most: number) => from + THREE.MathUtils.clamp(Math.atan2(Math.sin(to - from), Math.cos(to - from)), -most, most);

/** A pole of ash with a line at its end, along z from the lower hand. The line hangs as if the pole pointed a little upwards. */
function rodShape(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.005, 0.016, 2.9, 6).rotateX(Math.PI / 2).translate(0, 0, 1.1), line = new THREE.CylinderGeometry(0.0025, 0.0025, 5, 3).rotateX(-0.12).translate(0, -2.48, 2.85);
  const paint = (g: THREE.BufferGeometry, [r, gr, b]: readonly [number, number, number]) => g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position!.count }, () => [r, gr, b]).flat(), 3));
  return mergeGeometries([paint(pole, [0.20, 0.13, 0.07]), paint(line, [0.30, 0.29, 0.26])])!;
}

/** What villagers take notice of. The game writes it, once per picture. */
export const HEED: { dragon?: THREE.Vector3; player?: THREE.Vector3; raid: boolean; /** Somebody who speaks to everyone. */ talk?: THREE.Vector3 | undefined } = { raid: false };
/** Metres at which a dragon overhead stops the work. */
const STARTLES = 85;

const HANDS = ['socket_hand_R', 'socket_hand_L'] as const;

/** The people of Skarhold at their work. */
export class Folk extends THREE.Group {
  private readonly people: Person[] = [];
  private readonly herds: Herd[];
  private readonly held = new Map<string, THREE.InstancedMesh>();
  private last = -1;

  /** Fetch the villagers' models. */
  static models(names: readonly string[] = ['villager_a', 'villager_b']): Promise<Model[]> {
    return MeshoptSimplifier.ready.then(() => Promise.all(names.map(async (name) => ({ name, model: await loadAsset(name) }))));
  }

  /** Everything they do, posed ahead of time and a little at a time. */
  static *rehearse(models: readonly Model[]): Work {
    for (const { name, model } of models) yield* posed(name, model, EXTRAS, HANDS);
  }

  constructor(models: readonly Model[], props: Kit, posts: readonly Post[], rounds: readonly Round[], shelters: readonly THREE.Vector3[], dyes: readonly (readonly [number, number, number])[] = DYES) {
    super();
    const taken = new Set<THREE.Vector3>(), random = rng(77), total = posts.length + rounds.length;
    this.herds = models.map(({ name, model }) => new Herd(name, model, total, { extras: EXTRAS, points: HANDS, look }));
    this.add(...this.herds);
    [...posts.map((post) => ({ post })), ...rounds.map((round) => ({ round }))].forEach((job, i) => {
      // Neighbours in the list stand next to each other: never the same model in the same colour
      const herd = this.herds[i % this.herds.length]!, body = herd.join(), dye = dyes[(i * 3 + Math.floor(i / 2)) % dyes.length]!, pale = 0.85 + random() * 0.3;
      body.tint.setRGB(dye[0] * pale, dye[1] * pale, dye[2] * pale);
      body.size = 0.93 + random() * 0.13;
      const mine = rng(1000 + i * 37), shade = HAIR[Math.floor(mine() * HAIR.length)]!; // apart from `random`, or everybody would get another place to hide
      body.hair = new THREE.Color().setRGB(shade[0], shade[1], shade[2]);
      body.tone = mine() ** 2 * 0.8;
      body.stout = mine() * 1.7 - 0.7;
      const post = 'post' in job ? job.post : undefined, round = 'round' in job ? job.round : undefined;
      const start = post?.at ?? round!.way[0]!;
      // Everybody has a place of their own to hide
      const free = shelters.filter((s) => !taken.has(s) && Math.abs(s.y - start.y) < 0.8 && s.distanceTo(start) < 26).sort((a, b) => a.distanceTo(start) - b.distanceTo(start))[0];
      if (free) taken.add(free);
      const hiding = free?.clone().add(v.set((random() - 0.5) * 0.2, 0, (random() - 0.5) * 0.2));
      const person: Person = { body, herd, seed: random(), post, round, along: 0, back: false, wait: 0, startled: -20, hiding, hid: false, hears: 0.6 + random() * 0.6, alarmed: 0, turned: 0 };
      if (post) {
        body.position.copy(post.at);
        body.heading = post.heading;
        body.play(post.clip, { rate: (post.rate ?? 1) * (0.88 + person.seed * 0.24), fade: 0, at: random() * 5 });
      } else {
        person.along = random() * length(round!.way);
        body.position.copy(pointOn(round!.way, person.along));
      }
      this.people.push(person);
    });
    const rod = new THREE.InstancedMesh(rodShape(), new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85 }), total);
    rod.frustumCulled = false;
    rod.layers.enable(HERO_LAYER);
    this.held.set('rod', rod);
    this.add(rod);
    for (const piece of ['crate', 'bucket', 'basket', 'mallet']) {
      const mesh = new THREE.InstancedMesh(mergePieces(props, [placed(piece, new THREE.Vector3())], 1, new THREE.Vector3()), props.material, total);
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.layers.enable(HERO_LAYER);
      this.held.set(piece, mesh);
      this.add(mesh);
    }
  }

  update(time: number, camera: THREE.Camera): void {
    const dt = this.last < 0 ? 0 : THREE.MathUtils.clamp(time - this.last, 0, 0.25);
    // Another moment altogether: nobody remembers the last dragon
    if (time < this.last - 1) for (const p of this.people) p.startled = -20;
    this.last = time;
    // Whoever is too far off to be seen as a person goes on later from where they were
    for (const p of this.people) if (p.body.position.distanceTo(camera.position) < 330) this.live(p, dt, time);
    for (const herd of this.herds) {
      // In a talk somebody else is the one to look at
      herd.finest = HEED.talk ? 1 : 0;
      herd.update(dt, camera);
    }
    this.hand(camera);
    // The shadow of a bucket is not worth a draw call while faces fill the picture
    for (const mesh of this.held.values()) mesh.castShadow = !HEED.talk;
  }

  private live(p: Person, dt: number, time: number): void {
    const { body, post, round, seed } = p;
    if (HEED.raid) {
      // First they look up and cannot believe it, some longer than others. Then they let everything fall and run
      if (!p.alarmed && round?.holds) { p.dropped = body.position.clone(); p.turned = body.heading; }
      p.alarmed += dt;
      const { dragon } = HEED;
      if (dragon && p.alarmed < p.hears * 1.6) body.heading = turnTo(body.heading, Math.atan2(dragon.x - body.position.x, dragon.z - body.position.z), dt * 6);
      if (p.alarmed < 0.6 + (p.hears - 0.6) * 2.8) return body.play('look_up', { fade: 0.18 });
      if (p.hiding) return this.hide(p, dt);
      return body.play('cower', { rate: 0.8 + seed * 0.5 });
    }
    p.alarmed = 0;
    if (!p.hid) p.dropped = undefined;
    else {
      // Out again when it is over, back to where they were
      const home = post?.at ?? pointOn(round!.way, p.along);
      if (!this.go(p, home, 1.35, 'walk', dt)) return;
      p.hid = false;
      p.dropped = undefined; // and picked up again
    }
    const { dragon } = HEED, far = dragon ? dragon.distanceTo(body.position) : Infinity;
    if (far < STARTLES * p.hears && p.startled <= -14) p.startled = 3.5 + seed * 3;
    p.startled = Math.max(p.startled - dt, -20);
    const seated = post && /sit|mend/.test(post.clip);
    if (p.startled > 0 && dragon && !seated) {
      body.heading = turnTo(body.heading, Math.atan2(dragon.x - body.position.x, dragon.z - body.position.z), dt * 3.2);
      return body.play(round?.holds && round.holds !== 'bucket' ? 'carry_still' : seed > 0.8 ? 'wave' : 'look_up', { fade: 0.4 });
    }
    // Whoever stands near a talk leaves the work and listens
    const { talk } = HEED;
    if (talk && talk.distanceTo(body.position) < 13 && !seated) {
      const way = Math.atan2(talk.x - body.position.x, talk.z - body.position.z);
      body.heading = turnTo(body.heading, way, dt * (1.2 + seed * 1.6));
      return body.play(round?.holds && round.holds !== 'bucket' ? 'carry_still' : seed > 0.35 ? 'listen' : 'idle', { rate: 0.85 + seed * 0.3, fade: 0.6 });
    }
    if (post) {
      body.position.copy(post.at);
      body.heading = turnTo(body.heading, post.heading, dt * 2.4);
      return body.play(post.clip, { rate: (post.rate ?? 1) * (0.88 + seed * 0.24), fade: 0.5 });
    }
    this.walk(p, round!, dt, time);
  }

  private walk(p: Person, round: Round, dt: number, time: number): void {
    const { body } = p, whole = length(round.way), still = round.holds && round.holds !== 'bucket' ? 'carry_still' : 'idle';
    // Nobody walks into the player
    const { player } = HEED, ahead = v.set(Math.sin(body.heading), 0, Math.cos(body.heading));
    if (player && player.distanceTo(body.position) < 1.5 && ahead.dot(player.clone().sub(body.position)) > 0) return body.play(still, { fade: 0.25 });
    if (p.wait > 0) {
      p.wait -= dt;
      return body.play(still, { fade: 0.3 });
    }
    const pace = 1.12 + p.seed * 0.3, clip = round.holds === 'bucket' ? 'bucket' : round.holds ? 'carry' : 'walk';
    p.along += (p.back ? -1 : 1) * pace * dt;
    if (p.along <= 0 || p.along >= whole) {
      p.along = THREE.MathUtils.clamp(p.along, 0, whole);
      p.back = p.along > 0;
      p.wait = round.rest * (0.6 + ((time * 7.3 + p.seed) % 1) * 0.8);
    }
    const aim = pointOn(round.way, THREE.MathUtils.clamp(p.along + (p.back ? -0.7 : 0.7), 0, whole)).clone();
    body.position.copy(pointOn(round.way, p.along));
    if (aim.distanceTo(body.position) > 0.05) body.heading = turnTo(body.heading, Math.atan2(aim.x - body.position.x, aim.z - body.position.z), dt * 4.5);
    body.play(clip, { rate: pace / (1.338 * body.size), fade: 0.3 });
  }

  /** Walk or run straight to a place. True on arrival. */
  private go({ body }: Person, to: THREE.Vector3, pace: number, clip: string, dt: number): boolean {
    v.copy(to).sub(body.position);
    const far = Math.hypot(v.x, v.z);
    if (far < 0.25) return true;
    body.heading = turnTo(body.heading, Math.atan2(v.x, v.z), dt * 8);
    body.position.addScaledVector(v, Math.min((pace * dt) / far, 1));
    body.play(clip, { rate: pace / ((clip === 'run' ? 4.175 : 1.338) * body.size), fade: 0.2 });
    return false;
  }

  private hide(p: Person, dt: number): void {
    p.hid = true;
    if (this.go(p, p.hiding!, 3.6 + p.seed * 1.1, 'run', dt)) p.body.play('cower', { rate: 0.8 + p.seed * 0.5, fade: 0.25 });
  }

  /** Put into every hand what belongs there. */
  private hand(camera: THREE.Camera): void {
    const count = new Map([...this.held.keys()].map((k) => [k, 0])), nearest = new Map<string, number>();
    for (const { body, herd, round, post, hid, dropped, turned } of this.people) {
      const what = round?.holds ?? post?.holds;
      const away = (dropped ?? body.position).distanceTo(camera.position);
      if (!what || (hid && !dropped) || away > 45) continue;
      nearest.set(what, Math.min(nearest.get(what) ?? 99, away));
      const mesh = this.held.get(what)!, k = count.get(what)!;
      if (dropped) {
        // It lies where it fell, a bucket on its side
        matrix.makeRotationFromEuler(tipped.set(what === 'bucket' ? Math.PI / 2 : 0, turned + 0.7, 0, 'YXZ')).scale(v.setScalar(HELD[what])).setPosition(dropped.x + Math.sin(turned) * 0.5, dropped.y + (what === 'bucket' ? 0.16 : 0), dropped.z + Math.cos(turned) * 0.5);
        mesh.setMatrixAt(k, matrix);
        count.set(what, k + 1);
        continue;
      }
      herd.point('socket_hand_R', body, matrix);
      if (what === 'mallet') matrix.multiply(other.makeRotationX(Math.PI).setPosition(0, 0.09, 0));
      else if (what === 'rod') {
        // From one hand through the other, and out over the drop
        const back = v.setFromMatrixPosition(matrix).clone(), front = new THREE.Vector3().setFromMatrixPosition(herd.point('socket_hand_L', body, other));
        matrix.lookAt(front, back, THREE.Object3D.DEFAULT_UP).setPosition(back);
      } else {
        const hand = v.setFromMatrixPosition(matrix).clone();
        if (what === 'bucket') hand.y -= 0.5;
        else hand.lerp(v.setFromMatrixPosition(herd.point('socket_hand_L', body, other)), 0.5).add(v.set(Math.sin(body.heading) * 0.04, what === 'crate' ? -0.14 : -0.09, Math.cos(body.heading) * 0.04));
        matrix.makeRotationY(body.heading + Math.PI / 2 + (what === 'basket' ? Math.PI / 2 : 0)).scale(v.setScalar(HELD[what])).setPosition(hand);
      }
      mesh.setMatrixAt(k, matrix);
      count.set(what, k + 1);
    }
    for (const [what, mesh] of this.held) {
      mesh.count = count.get(what)!;
      mesh.visible = mesh.count > 0;
      mesh.castShadow = (nearest.get(what) ?? 99) < 14; // farther off the shadow is a few dots
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

/** The people's own material, with clothes of every colour. Faces and hands keep theirs. The far model has its colours in its corners. */
export function look(source: THREE.MeshStandardMaterial, { tint, tone, hair, head }: Own): THREE.Material {
  if (source.userData.metres === undefined) {
    const far = new THREE.MeshStandardNodeMaterial().copy(source as never) as THREE.MeshStandardNodeMaterial;
    far.color.setRGB(1, 1, 1);
    return far;
  }
  const material = personMaterial(source) as THREE.MeshStandardNodeMaterial;
  const skin = saturate(texture(source.map!).a.mul(2).sub(1));
  const paint = material.colorNode as unknown as THREE.Node<'vec3'>, grey = dot(paint, vec3(0.3, 0.59, 0.11));
  const hairy = mix(paint, vec3(grey), 0.85).mul(hair), crown = smoothstep(0.55, 0.85, head);
  material.colorNode = mix(mix(paint.mul(tint), select(hair.x.lessThan(0), paint, hairy), crown), paint.mul(mix(vec3(1), vec3(0.74, 0.60, 0.50), tone)), skin);
  return material;
}

const length = (way: readonly THREE.Vector3[]) => way.reduce((sum, p, i) => sum + (i ? p.distanceTo(way[i - 1]!) : 0), 0);
const spot = new THREE.Vector3();
function pointOn(way: readonly THREE.Vector3[], along: number): THREE.Vector3 {
  for (let i = 1; i < way.length; i++) {
    const step = way[i]!.distanceTo(way[i - 1]!);
    if (along <= step || i === way.length - 1) return spot.lerpVectors(way[i - 1]!, way[i]!, Math.min(along / step, 1));
    along -= step;
  }
  return spot.copy(way[0]!);
}

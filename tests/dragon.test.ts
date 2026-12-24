import { NodeIO, type Document, type Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { beforeAll, describe, expect, it } from 'vitest';
import { flightPose, FlyingBody, steadyMotion, type FlightMotion } from '../src/dragon/flight';

const STAGES = ['stage_0_hatchling', 'tier_1_scout', 'tier_2_soarer', 'tier_3_storm_apex'];
const sides = (names: string[]) => names.flatMap((n) => [`${n}_L`, `${n}_R`]);
const count = (name: string, n: number) => Array.from({ length: n }, (_, i) => `${name}_${i + 1}`);
/** The contract in docs/ASSET_PIPELINE_GUIDE.md. */
const BONES = [
  'root', 'pelvis', 'head', 'jaw', ...['spine', 'neck'].flatMap((n) => [1, 2, 3, 4].map((i) => `${n}_0${i}`)),
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => `tail_0${i}`),
  ...sides(['eyelid', 'wing_shoulder', 'wing_elbow', 'wing_wrist', 'leg_front', 'leg_rear', ...count('wing_finger', 5), ...count('talon_front', 4), ...count('talon_rear', 4)]),
];
const SOCKETS = ['saddle', 'tail_fin', 'winch', 'lantern', 'rider_hip', 'breath_origin'].map((n) => `socket_${n}`);

describe('Vael', () => {
  let doc: Document;
  const node = (name: string) => doc.getRoot().listNodes().find((n) => n.getName() === name);
  const parts = (level: number): Primitive[] => node(`vael_LOD${level}`)!.getMesh()!.listPrimitives();
  const triangles = (level: number) => parts(level).reduce((sum, p) => sum + p.getIndices()!.getCount() / 3, 0);

  beforeAll(async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    doc = await io.read('assets/processed/vael.glb');
  });

  it('has every bone and gear socket the game relies on', () => {
    const joints = doc.getRoot().listSkins()[0]!.listJoints().map((j) => j.getName());
    expect(BONES.filter((b) => !joints.includes(b))).toEqual([]);
    expect(SOCKETS.filter((s) => !node(s)?.getParentNode())).toEqual([]);
  });
  it('stays inside the triangle budget at each level of detail', () => {
    expect(triangles(0)).toBeGreaterThan(40_000);
    expect(triangles(0)).toBeLessThanOrEqual(60_000);
    expect(triangles(1)).toBeLessThan(triangles(0) / 2);
    expect(triangles(2)).toBeLessThan(8_000);
  });
  it('carries every growth stage, and tier 1 is the model as sculpted', () => {
    expect(node('vael_LOD0')!.getMesh()!.getExtras().targetNames).toEqual(STAGES);
    expect(Object.keys(JSON.parse(node('vael_rig')!.getExtras().stages as string) as object)).toEqual(STAGES);
  });
  it('faces +z with its feet on the ground', () => {
    const at = (name: string) => node(name)!.getWorldTranslation();
    expect(at('head')[2]).toBeGreaterThan(1);
    expect(at('tail_08')[2]).toBeLessThan(-3);
    expect(at('wing_wrist_L')[0]).toBeGreaterThan(1.5);
    for (const talon of sides([...count('talon_front', 4), ...count('talon_rear', 4)])) expect(at(talon)[1]).toBeLessThan(0.25);
  });
  it.each([0, 1, 2])('has fully weighted skin at level %i, as much on the right bones as on the left', (level) => {
    const joints = node(`vael_LOD${level}`)!.getSkin()!.listJoints().map((j) => j.getName());
    const pull = new Map<string, number>();
    let loose = 0;
    for (const part of parts(level)) {
      const [which, weight] = [part.getAttribute('JOINTS_0')!, part.getAttribute('WEIGHTS_0')!];
      for (let v = 0; v < which.getCount(); v++) {
        const w = weight.getElement(v, []);
        if (Math.abs(w.reduce((a, b) => a + b, 0) - 1) > 0.02) loose++;
        which.getElement(v, []).forEach((j, i) => pull.set(joints[j]!, (pull.get(joints[j]!) ?? 0) + w[i]!));
      }
    }
    expect(loose).toBe(0);
    for (const bone of ['wing_shoulder', 'wing_wrist', 'leg_front', 'leg_rear', 'wing_finger_3']) {
      const [left, right] = [pull.get(`${bone}_L`) ?? 0, pull.get(`${bone}_R`) ?? 0];
      expect(left).toBeGreaterThan(0);
      expect(right / left).toBeCloseTo(1, level ? 0 : 1);
    }
  });
});

describe('legs', () => {
  const settled = (motion: Partial<FlightMotion>) => {
    const body = new FlyingBody();
    let turns = body.update({ ...steadyMotion(), ...motion }, 1 / 60);
    for (let i = 0; i < 240; i++) turns = body.update({ ...steadyMotion(), ...motion }, 1 / 60);
    return structuredClone(turns);
  };
  it('are swept back by speed and reach ahead with lifted feet to land', () => {
    const [slow, fast, landing] = [settled({ speed: 12 }), settled({ speed: 45 }), settled({ speed: 9, flare: 1 })];
    // The forearm is folded at an easy pace and stretched out along the belly at speed
    expect(slow.leg_front_lower_L![0]).toBeLessThan(-80);
    expect(fast.leg_front_lower_L![0]).toBeGreaterThan(0);
    for (const leg of ['leg_front_L', 'leg_rear_L', 'leg_front_R', 'leg_rear_R']) {
      expect(fast[leg]![0]).toBeGreaterThan(slow[leg]![0]);
      expect(landing[leg]![0]).toBeLessThan(0);
    }
    expect(landing.leg_front_foot_L![0]).toBeLessThan(slow.leg_front_foot_L![0] - 90);
  });
});

describe('free flight', () => {
  const level = { ...steadyMotion(), beat: 0.3 };
  const side = (turns: Record<string, number[]>, name: string) => turns[name]![1]!;
  it('is the plain flight pose when nothing special happens', () => {
    const plain = flightPose(level);
    for (const [name, turn] of Object.entries(new FlyingBody().update(level, 0.01))) {
      turn.forEach((v, i) => expect(v, name).toBeCloseTo(plain[name]![i]!, 9));
    }
  });
  it('leads a turn with the head and lets the tail follow bone by bone', () => {
    const body = new FlyingBody(), rest = flightPose(level);
    const turned = body.update({ ...level, turnRate: 50 }, 0.1);
    expect(side(turned, 'head')).toBeLessThan(side(rest, 'head'));
    const bend = [1, 4, 8].map((i) => side(turned, `tail_0${i}`) - side(rest, `tail_0${i}`));
    expect(bend[0]).toBeGreaterThan(bend[1]!);
    expect(bend[1]).toBeGreaterThan(bend[2]!);
    expect(bend[2]).toBeGreaterThan(0);
  });
  it('folds both wings the same way in a dive', () => {
    const { wing_wrist_L: left, wing_wrist_R: right } = new FlyingBody().update({ ...level, tuck: 1 }, 0.01);
    expect(left![1]).toBeGreaterThan(60);
    expect(right![1]).toBeCloseTo(-left![1]);
  });
});

describe('flight pose', () => {
  const at = (beat: number) => flightPose({ beat, effort: 1, time: 3 });
  it('repeats exactly each beat and only turns bones that exist', () => {
    expect(at(1.25)).toEqual(at(0.25));
    expect(Object.keys(at(0.3)).filter((n) => !BONES.includes(n) && !/_(lower|hock|foot)_[LR]$/.test(n))).toEqual([]);
  });
  it('raises the wings at the start of a beat and lowers them by the end of the downstroke', () => {
    expect(at(0).wing_shoulder_L![2]).toBeGreaterThan(30);
    expect(at(0.55).wing_shoulder_L![2]).toBeLessThan(-20);
  });
  it('mirrors left and right', () => {
    const { wing_elbow_L: left, wing_elbow_R: right } = at(0.7);
    expect(right).toEqual([left![0], -left![1], -left![2]]);
  });
});

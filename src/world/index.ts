import * as THREE from 'three/webgpu';
import { atOnce, bySlices, type Work } from '../core/slices';
import { buildAcademy, buildCourtyard } from './academy';
import { buildCrown, type CrownPart } from './crown';
import { LAMPS, LampLight } from './lamps';
import { buildMeadows } from './meadows';
import { buildPool } from './pool';
import { buildTerrain } from './terrain';
import { buildSkarhold } from './skarhold';
import { buildWildlife } from './wildlife';

/** One part of the world. update runs every frame, before drawing. */
export interface WorldPart {
  object: THREE.Object3D;
  update?: (camera: THREE.Camera, time: number) => void;
  /** Building that needs the rest of the world to stand already. Runs once, before the first update. */
  erect?: () => Work;
  /** Other parts have joined the world. */
  joined?: () => void;
  /** Pictures for what is out of sight at first. */
  rest?: () => Promise<void>;
}

/** What stands behind the title. Buildings stand on the rock listed before them. */
const FIRST: (() => Promise<WorldPart>)[] = [buildTerrain, buildAcademy, buildMeadows, buildPool];
/** What comes in while the title shows or the story runs: its files, and then its place in the world. */
const LATER = { village: buildSkarhold, court: buildCourtyard, wildlife: buildWildlife } as const;
export type LaterPart = keyof typeof LATER;

export interface World extends WorldPart {
  crown: CrownPart;
  /** The pictures of the rocks that cannot be seen from the title. */
  rest(): Promise<void>;
  /** Fetch a part and put it up a little at a time, once for all who ask. ready: what else must be done before it can be seen. */
  bring(name: LaterPart, ready?: (object: THREE.Object3D) => Promise<void>): Promise<THREE.Object3D>;
}

/** whole: everything at once, for pictures of places. */
export async function buildWorld(whole: boolean): Promise<World> {
  const crowned = buildCrown(), object = new THREE.Group(), coming = new Map<LaterPart, Promise<THREE.Object3D>>();
  // Every lit material depends on the lights that there are, so this one is here from the start
  object.add(new LampLight());
  const parts = await Promise.all([...FIRST.map((build) => build()), crowned]), late = whole ? await Promise.all(Object.values(LATER).map((build) => build())) : [];
  parts.unshift(...late);
  if (whole) await Promise.all(parts.map((p) => p.rest?.()));
  object.add(...parts.map((p) => p.object));
  let standing = false;
  return {
    object, crown: await crowned,
    update: (camera, time) => {
      if (!standing) for (const { erect } of parts) if (erect) atOnce(erect());
      standing = true;
      for (const p of parts) p.update?.(camera, time);
      LAMPS.update(camera.position, time);
    },
    rest: async () => void (await Promise.all(parts.map((p) => p.rest?.()))),
    bring(name, ready) {
      let part = coming.get(name);
      if (!part) {
        coming.set(name, part = (async () => {
          const made = await LATER[name]();
          made.object.visible = false;
          object.add(made.object);
          if (made.erect) await bySlices(made.erect());
          await ready?.(made.object);
          made.object.visible = true;
          parts.unshift(made);
          for (const p of parts) p.joined?.();
          return made.object;
        })());
        part.catch(() => coming.delete(name));
      }
      return part;
    },
  };
}

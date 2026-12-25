import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { lipOf } from './fallCourse';
import type { Fall } from './terrainWater';

/** The stream that feeds a great fall, and the bed that it has cut into the top of the rock. All in metres of the rock's own model. */

/** Metres of water over the middle of the bed, and how far the banks stand out of it. */
const DEEP = 0.8, BANK = 0.35;
/** How the water curves down once it has left its bed: metres, for the square of the metres out. */
export const LEAP = 0.12;
/** The banks begin at this share of the stream's half width. */
const SHORE = 1.12;
/** Longest edges of the ground in and beside the bed, for each level of detail. */
export const EDGES = [2.4, 3.6, 7] as const;

export interface Stream {
  /** Where it springs, and the way it runs, level. */
  from: THREE.Vector3;
  way: THREE.Vector3;
  long: number;
  /** At even steps from the spring to the lip: the height of its surface, which never rises, and metres from its line to either bank. */
  level: number[];
  left: number[];
  right: number[];
  /** The way of the fall itself, from the end of the bed. */
  path: Fall['path'];
}

const { smoothstep, lerp, clamp } = THREE.MathUtils;
const STATIONS = 16;
/** Ground this far below the water is no bank, but the edge of the rock. */
const DROP = 5;

const read = (list: readonly number[], share: number): number => {
  const at = clamp(share, 0, 1) * (list.length - 1), i = Math.min(Math.floor(at), list.length - 2);
  return lerp(list[i]!, list[i + 1]!, at - i);
};
export const levelAt = (s: Stream, share: number): number => read(s.level, share);
/** Metres to the left (or for a negative side, the right) bank. */
export const widthAt = (s: Stream, share: number, side: number): number => read(side < 0 ? s.right : s.left, share);

/** The highest ground under a height, or undefined. */
export type Ground = (x: number, z: number, under: number) => number | undefined;

/** The stream that feeds a fall, as wide as the ground there lets it be. None if the fall does not begin on open ground, but on a building, say. */
export function streamOf(fall: Fall, ground: Ground): Stream | undefined {
  const path = fall.path.map((v) => new THREE.Vector3(...v)), lip = lipOf(path);
  if (!lip) return undefined;
  const from = path[0]!, way = path[lip]!.clone().sub(from).setY(0), known = way.length();
  way.normalize();
  const top = path.slice(0, lip + 1).map((v) => v.y), brink = path[lip]!.y;
  // The path leaves the ground early. The water stays on it for as long as it does not fall away
  let more = 0;
  for (let y = brink; more < 14; more++) {
    const next = ground(from.x + way.x * (known + more + 1), from.z + way.z * (known + more + 1), y + 2);
    if (next === undefined || next < y - 1.1) break;
    y = Math.min(y, next);
  }
  const long = known + more, guess = (share: number) => read(top, share * long / known);
  const lie = (share: number, aside: number, under: number) => ground(from.x + way.x * share * long - way.z * aside, from.z + way.z * share * long + way.x * aside, under);
  const bare = Array.from({ length: STATIONS }, (_, i) => lie(i / (STATIONS - 1), 0, guess(i / (STATIONS - 1)) + 12));
  // The fall may begin a few metres out from the edge: the stream ends with the ground, and its water shoots across
  let last = STATIONS - 1;
  while (last > 0 && !(bare[last]! > brink - DROP)) last--;
  for (; last >= (STATIONS - 1) * 0.6; last--) {
    const found = attempt(last);
    if (found) return found;
  }
  return undefined;

  function attempt(last: number): Stream | undefined {
    const heights: number[] = [];
    for (let i = last; i >= 0; i--) {
      // It lies on the ground as it really is, and comes down to the height of the fall at the end
      const here = bare[i]! > guess(i / (STATIONS - 1)) - 12 ? bare[i]! + 0.45 : -Infinity, end = Math.min(Math.max(brink, bare[last]! - 1.5), bare[last]! + 0.45);
      heights.unshift(i === last ? end : Math.max(here === -Infinity ? here : lerp(here, end, smoothstep(i / last, 0.75, 1)), heights[0]!));
  }
    // Rock comes in steps, and water wears them down
    for (let k = 0; k < 3; k++) for (let i = last - 1, after = heights[last]!; i > 0; i--) after = heights[i] = (heights[i - 1]! + heights[i]! + after) / 3;
    const row = heights.map((level, i) => {
      const share = i / (STATIONS - 1), on = i / last;
      // It gathers from a small spring, and its banks come and go
      const room = (side: number) => {
        const far = (fall.width / 2) * lerp(0.16, 1, smoothstep(on, -0.05, 0.95)) * (1 + 0.16 * Math.sin(on * 9 + fall.width + side * 2) * (1 - on));
        for (let out = 0; out < far + 1.6; out += 0.4) if (!(lie(share, out * side, level + 14)! > level - DROP)) return out - 1.8;
        return far;
      };
      return { level, left: room(1), right: room(-1) };
    });
    // It begins below the last place where there is no ground to run on
    let first = 0;
    row.forEach((r, i) => { if (Math.min(r.left, r.right) < 0.5) first = i + 1; });
    const kept = row.slice(first), metres = long / (STATIONS - 1);
    if ((kept.length - 1) * metres < 5 || kept.length < 3) return undefined;
    if (first) for (const [i, r] of kept.entries()) { const small = lerp(0.35, 1, Math.min(i / 4, 1)); r.left *= small; r.right *= small; }
    const gentle = (side: 'left' | 'right') => kept.map((r, i) => Math.min(r[side], (r[side] + (kept[i - 1] ?? r)[side] + (kept[i + 1] ?? r)[side]) / 3));
    return {
      from: from.clone().addScaledVector(way, first * metres), way, long: (kept.length - 1) * metres, level: kept.map((r) => r.level), left: gentle('left'), right: gentle('right'),
      path: pathFrom(path, lip, from.clone().addScaledVector(way, last * metres).setY(kept.at(-1)!.level), way),
    };
  }
}

/** The rest of a fall's path, once it begins at another place: never closer to the rock than that. */
function pathFrom(path: readonly THREE.Vector3[], lip: number, end: THREE.Vector3, way: THREE.Vector3): Fall['path'] {
  const reach = end.dot(way), rest = path.slice(lip + 1).filter((p) => p.y < end.y - 3).map((p, i) => p.clone().addScaledVector(way, Math.max(reach + 1 + Math.min(i, 3) * 0.8 - p.dot(way), 0)));
  return [end, ...rest].map((p) => p.toArray());
}

/** Metres along a stream and to the left of its line, the metres to the bank on that side, and the height of its surface. */
export function inStream(s: Stream, x: number, z: number): { along: number; aside: number; half: number; level: number } {
  const dx = x - s.from.x, dz = z - s.from.z, along = dx * s.way.x + dz * s.way.z, share = clamp(along / s.long, 0, 1), aside = dx * -s.way.z + dz * s.way.x;
  return { along, aside, half: widthAt(s, share, aside), level: levelAt(s, share) };
}

/** The ground in and round the upper ends of these falls, from the triangles there. */
export function groundOf(geometry: THREE.BufferGeometry, place: THREE.Matrix4, falls: readonly Fall[]): Ground {
  const at = geometry.attributes.position as THREE.BufferAttribute, index = geometry.getIndex()!, points = new Float32Array(at.count * 3), v = new THREE.Vector3(), near: number[] = [];
  for (let i = 0; i < at.count; i++) v.fromBufferAttribute(at, i).applyMatrix4(place).toArray(points, i * 3);
  const zones = falls.map((f) => ({ box: new THREE.Box3().setFromPoints(f.path.slice(0, lipOf(f.path.map((q) => new THREE.Vector3(...q))) + 1).map((q) => new THREE.Vector3(...q))).expandByScalar(f.width / 2 + 3) }));
  const box = new THREE.Box3();
  for (let t = 0; t < index.count; t += 3) {
    box.makeEmpty();
    for (let k = 0; k < 3; k++) box.expandByPoint(v.fromArray(points, index.getX(t + k) * 3));
    if (zones.some((z) => z.box.intersectsBox(box))) for (let k = 0; k < 3; k++) near.push(...points.subarray(index.getX(t + k) * 3, index.getX(t + k) * 3 + 3));
  }
  return (x, z, under) => {
    let best: number | undefined;
    for (let t = 0; t < near.length; t += 9) {
      const ax = near[t]!, ay = near[t + 1]!, az = near[t + 2]!, bx = near[t + 3]!, by = near[t + 4]!, bz = near[t + 5]!, cx = near[t + 6]!, cy = near[t + 7]!, cz = near[t + 8]!;
      const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
      if (Math.abs(area) < 1e-6) continue;
      const u = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area, w = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;
      if (u < 0 || w < 0 || u + w > 1) continue;
      const y = ay + (by - ay) * u + (cy - ay) * w;
      if (y <= under && (best === undefined || y > best)) best = y;
    }
    return best;
  };
}

/** What a stream makes of the ground at a place: the new height, and how wet it is. */
export function dug(s: Stream, x: number, y: number, z: number): { y: number; wet: number; moved: number } {
  const { along, aside, half, level: last } = inStream(s, x, z), past = Math.max(along - s.long, 0), level = last - LEAP * past ** 2, before = Math.max(-along, 0), out = Math.hypot(Math.max(Math.abs(aside) - half * SHORE, 0), before);
  const q = Math.max(Math.abs(aside) / half, before / 2.5), wide = 3 + Math.abs(y - level) * 1.2;
  // The cliff below the lip is left alone, but no stone stands in the way of the water as it leaps
  const mine = (1 - smoothstep(out, 0, wide)) * smoothstep(y - level, -11, -6.5) * (1 - smoothstep(past, 3, 5)) * (past && y < level - DEEP ? 0 : 1);
  if (mine <= 0) return { y, wet: 0, moved: 0 };
  const bed = q < SHORE ? lerp(level - DEEP, level + BANK, smoothstep(q, 0.35, SHORE)) : level + BANK;
  return { y: lerp(y, bed, mine), wet: 1 - smoothstep(q, 1.05, 1.4), moved: mine };
}

/** Cut the beds of its streams into every near level of detail of a rock, and say where they run: one entry for each fall. Call it once, before anything is built from the model. */
export function cutBeds(gltf: GLTF, name: string, falls: readonly Fall[]): (Stream | undefined)[] {
  if (!falls.length) return [];
  gltf.scene.updateMatrixWorld(true);
  const meshOf = (level: number) => gltf.scene.getObjectByName(`${name}_LOD${level}`) as THREE.Mesh, finest = meshOf(0), ground = groundOf(finest.geometry, finest.matrixWorld, falls);
  const all = falls.map((f) => streamOf(f, ground)), streams = all.filter((s) => s !== undefined);
  if (streams.length) EDGES.forEach((longest, level) => {
    const mesh = meshOf(level);
    mesh.geometry = cutGround(mesh.geometry, mesh.matrixWorld, streams, longest);
    // The new shape is in metres already
    mesh.removeFromParent();
    mesh.position.set(0, 0, 0);
    mesh.quaternion.identity();
    mesh.scale.setScalar(1);
    gltf.scene.add(mesh);
  });
  gltf.scene.updateMatrixWorld(true);
  return all;
}

const SIZES = { position: 3, normal: 3, uv: 2, color: 4 } as const;
type Name = keyof typeof SIZES;

export function cutGround(source: THREE.BufferGeometry, place: THREE.Matrix4, streams: readonly Stream[], longest: number): THREE.BufferGeometry {
  const turn = new THREE.Matrix3().getNormalMatrix(place), v = new THREE.Vector3(), count = source.attributes.position!.count;
  const data = {} as Record<Name, number[]>;
  for (const name of Object.keys(SIZES) as Name[]) {
    const from = source.getAttribute(name) as THREE.BufferAttribute | undefined, list: number[] = data[name] = [];
    if (!from) continue;
    for (let i = 0; i < count; i++) {
      if (name === 'position') list.push(...v.fromBufferAttribute(from, i).applyMatrix4(place).toArray());
      else if (name === 'normal') list.push(...v.fromBufferAttribute(from, i).applyMatrix3(turn).normalize().toArray());
      else for (let k = 0; k < SIZES[name]; k++) list.push(k < from.itemSize ? from.getComponent(i, k) : 1);
    }
  }
  const { position: p, normal: n, color } = data;
  let index = Array.from(source.getIndex()!.array);

  // An edge is halved by its own length and place alone, so both of its triangles agree and no gap opens
  const near = (i: number, j: number) => streams.some((s) => {
    const x = (p[i * 3]! + p[j * 3]!) / 2, y = (p[i * 3 + 1]! + p[j * 3 + 1]!) / 2, z = (p[i * 3 + 2]! + p[j * 3 + 2]!) / 2, reach = Math.hypot(p[i * 3]! - p[j * 3]!, p[i * 3 + 2]! - p[j * 3 + 2]!) / 2;
    const { along, aside, half, level } = inStream(s, x, z);
    return along > -5 - reach && along < s.long + 4 + reach && Math.abs(aside) < half * SHORE + 5 + reach && Math.abs(y - level) < 10 + reach;
  });
  for (let pass = 0; pass < 6; pass++) {
    const halves = new Map<string, number>(), next: number[] = [];
    const half = (i: number, j: number): number => {
      const key = i < j ? `${i},${j}` : `${j},${i}`, known = halves.get(key);
      if (known !== undefined) return known;
      let made = -1;
      if (Math.hypot(p[i * 3]! - p[j * 3]!, p[i * 3 + 1]! - p[j * 3 + 1]!, p[i * 3 + 2]! - p[j * 3 + 2]!) > longest && near(i, j)) {
        made = p.length / 3;
        for (const name of Object.keys(SIZES) as Name[]) {
          const list = data[name], size = SIZES[name];
          if (list.length) for (let k = 0; k < size; k++) list.push((list[i * size + k]! + list[j * size + k]!) / 2);
        }
      }
      halves.set(key, made);
      return made;
    };
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [index[t]!, index[t + 1]!, index[t + 2]!], corners: number[] = [];
      for (const [i, j] of [[a, b], [b, c], [c, a]] as const) {
        corners.push(i);
        const m = half(i, j);
        if (m >= 0) corners.push(m);
      }
      if (corners.length === 6) next.push(corners[0]!, corners[1]!, corners[5]!, corners[1]!, corners[2]!, corners[3]!, corners[3]!, corners[4]!, corners[5]!, corners[1]!, corners[3]!, corners[5]!);
      else {
        // A fan from a corner that was made just now, or its first triangle would have no width
        const from = Math.max(corners.findIndex((i) => i !== a && i !== b && i !== c), 0);
        for (let k = 1; k < corners.length - 1; k++) next.push(corners[from]!, corners[(from + k) % corners.length]!, corners[(from + k + 1) % corners.length]!);
      }
    }
    const done = next.length === index.length;
    index = next;
    if (done) break;
  }

  const moved = new Float32Array(p.length / 3);
  for (let i = 0; i < moved.length; i++) {
    for (const s of streams) {
      const { y, wet, moved: by } = dug(s, p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!);
      if (!by) continue;
      p[i * 3 + 1] = y;
      moved[i] = Math.max(moved[i]!, by);
      if (color.length) color[i * 4 + 1] = Math.max(color[i * 4 + 1]!, wet);
    }
  }
  // Corners that lie on each other, along the seams of the texture, share one normal
  const sums = new Map<string, THREE.Vector3>(), key = (i: number) => `${Math.round(p[i * 3]! * 50)},${Math.round(p[i * 3 + 1]! * 50)},${Math.round(p[i * 3 + 2]! * 50)}`;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < moved.length; i++) if (moved[i]) sums.set(key(i), new THREE.Vector3());
  for (let t = 0; t < index.length; t += 3) {
    const three = [index[t]!, index[t + 1]!, index[t + 2]!];
    if (!three.some((i) => moved[i])) continue;
    const [i, j, k] = three as [number, number, number];
    a.fromArray(p, i * 3); b.fromArray(p, j * 3).sub(a); c.fromArray(p, k * 3).sub(a);
    b.cross(c);
    for (const corner of three) sums.get(key(corner))?.add(b);
  }
  for (let i = 0; i < moved.length; i++) {
    const sum = moved[i] ? sums.get(key(i))! : undefined;
    if (sum?.lengthSq()) v.fromArray(n, i * 3).lerp(a.copy(sum).normalize(), Math.min(moved[i]! * 2, 1)).normalize().toArray(n, i * 3);
  }

  const geometry = new THREE.BufferGeometry();
  for (const name of Object.keys(SIZES) as Name[]) if (data[name].length) geometry.setAttribute(name, new THREE.Float32BufferAttribute(data[name], SIZES[name]));
  geometry.setIndex(index);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

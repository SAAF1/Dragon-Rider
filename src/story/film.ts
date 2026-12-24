import * as THREE from 'three/webgpu';
import type { CopyKey } from '../core/copy';
import type { Shot } from '../play/director';
import type { Step } from './runner';
import type { Stage } from './stage';

const UP = new THREE.Vector3(0, 1, 0);
/** A place seen from another: metres to the right, up and ahead of someone who faces heading. */
export function beside(p: THREE.Vector3, heading: number, right: number, up: number, ahead: number): THREE.Vector3 {
  const sin = Math.sin(heading), cos = Math.cos(heading);
  return new THREE.Vector3(p.x - cos * right + sin * ahead, p.y + up, p.z + sin * right + cos * ahead);
}

/** A face and the way it looks. */
export interface Face { face: THREE.Vector3; heading: number }

/**
 * Head and shoulders on a long lens. side: 1 puts the camera to the right of where they look, -1 to the left, and more of it
 * shows more of the profile. If who is an Actor, the camera goes along when they walk. The face sits a little off the middle, with room in front of the eyes, and drop higher than it.
 */
export function closeUp(who: Face, side = 0.6, distance = 1.55, { fov = 28, low = 0, room = 0.16, drop = 0.13 } = {}): Shot {
  const { face, heading } = who, from = beside(face, heading, distance * Math.sin(side), low, distance * Math.cos(side));
  const way = face.clone().sub(from).normalize(), across = way.clone().cross(UP).normalize();
  const at = face.clone().addScaledVector(across, Math.sign(side) * room * distance * 0.5).setY(face.y - drop * distance * 0.5);
  // A nod or a breath does not move the camera, a step does
  const gone = new THREE.Vector3(), now = new THREE.Vector3();
  let last = 0;
  const along = (t: number) => {
    now.copy(who.face).sub(face);
    // Only what goes beyond a hand's breadth counts, and no more of it than that: a sway at the limit must not twitch
    now.multiplyScalar(Math.max(now.length() - 0.12, 0) / Math.max(now.length(), 1e-6));
    gone.lerp(now, 1 - Math.exp(-4 * Math.max(t - last, 0)));
    last = t;
    return gone;
  };
  // It creeps in while they speak
  return { from: (t) => from.clone().addScaledVector(way, Math.min(t * 0.018, 0.16)).add(along(t)), at: () => at.clone().add(gone), fov, hand: 0.7 };
}

/** Over someone's shoulder at whom they talk to. side: which shoulder, 1 is the right one. */
export function over(near: Face, far: Face, side: 1 | -1, fov = 30, back = 1.15): Shot {
  const way = far.face.clone().sub(near.face).setY(0).normalize(), across = way.clone().cross(UP).normalize();
  const from = near.face.clone().addScaledVector(way, -back).addScaledVector(across, side * 0.52).setY(near.face.y + 0.1);
  const at = far.face.clone().addScaledVector(across, side * -0.12).setY(far.face.y - 0.12);
  return { from, at, fov, hand: 0.7 };
}

/** People talk: each line has a shot of its own, or stays with the last one. */
export function talk(lines: readonly CopyKey[], shots: Partial<Record<string, (w: Stage) => Shot | undefined>>, rest: Partial<Step<Stage>> = {}): Step<Stage> {
  let shown: string | undefined;
  return {
    say: lines,
    ...rest,
    enter(w) {
      shown = undefined;
      rest.enter?.(w);
    },
    update(w, dt, t) {
      const { line } = w.hud;
      if (line && line !== shown) {
        shown = line;
        const shot = shots[line.slice(line.lastIndexOf('.') + 1, line.lastIndexOf('_'))]?.(w);
        if (shot) w.director.show(shot);
      }
      rest.update?.(w, dt, t);
    },
    until: (w, t) => t > 0.6 && !w.hud.speaking && (rest.until?.(w, t) ?? true),
  };
}

/** Several people in one picture, seen from the side. clear says how much of the way to the camera is open, 0 to 1. */
export function two(who: readonly Face[], flank: THREE.Vector3, fov = 36, up = 0, clear?: (eye: THREE.Vector3, at: THREE.Vector3) => number): Shot {
  const middle = who.reduce((sum, { face }) => sum.add(face), new THREE.Vector3()).divideScalar(who.length), across = flank.clone().cross(UP);
  const half = Math.max(...who.map(({ face }) => Math.abs(face.clone().sub(middle).dot(across)))) + 0.55;
  // The picture is 16 by 9
  const far = Math.max(half / (Math.tan(THREE.MathUtils.degToRad(fov / 2)) * 1.6), 1.9);
  const at = middle.clone().setY(middle.y - 0.2 - up * 0.2), eye = middle.clone().addScaledVector(flank, far).addScaledVector(across, far * 0.16).setY(middle.y + up - 0.05);
  const share = clear?.(eye, middle) ?? 1;
  if (share < 1) eye.lerp(middle, 1 - Math.max(share, 0.45));
  return { from: (t) => eye.clone().addScaledVector(across, -t * 0.02), at, fov, hand: 0.6 };
}

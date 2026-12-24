/** Plays like a fair player: from what the game reports, which keys to hold now. Shared by the play tests and by stills.mjs. */
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** Keys that walk or run towards a point, as seen by the camera. */
export function walk(n, to, run = false) {
  const off = wrap(Math.atan2(to.x - n.at.x, to.z - n.at.z) - n.yaw), keys = run ? ['ShiftLeft'] : [];
  if (Math.cos(off) > 0.38) keys.push('KeyW');
  if (Math.cos(off) < -0.38) keys.push('KeyS');
  if (Math.sin(off) > 0.38) keys.push('KeyA');
  if (Math.sin(off) < -0.38) keys.push('KeyD');
  return keys;
}

/** Keys that fly towards a point. beat: whether to beat the wings hard on the way. */
export function fly(n, to, beat = true) {
  const d = flat(n.at, to), off = wrap(Math.atan2(to.x - n.at.x, to.z - n.at.z) - n.flight.heading), up = Math.atan2(to.y - n.at.y, d), keys = beat ? ['Space'] : [];
  if (off > 0.05) keys.push('KeyA');
  if (off < -0.05) keys.push('KeyD');
  if (up > n.flight.pitch - 0.06) keys.push('KeyW');
  if (up < n.flight.pitch - 0.3) keys.push('KeyS');
  return keys;
}

/** Go to the goal, and press what the hint asks for once there. */
export function follow(n) {
  if (n.filmed || n.phase !== 'playing') return [];
  if (n.flight) return n.goal ? fly(n, n.goal) : [];
  if (n.goal && flat(n.at, n.goal) > 1.4) return walk(n, n.goal);
  return n.hint?.includes('KeyE') && Math.floor(n.clock * 4) % 2 ? ['KeyE'] : [];
}

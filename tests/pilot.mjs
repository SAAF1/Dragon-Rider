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
  // As much bank as the turn needs, and no more
  const more = Math.max(-1.1, Math.min(1.1, -off * 2.6)) - (n.flight.bank ?? 0);
  if (more < -0.12) keys.push('KeyA');
  if (more > 0.12) keys.push('KeyD');
  if (up > n.flight.pitch - 0.06) keys.push('KeyW');
  if (up < n.flight.pitch - 0.3) keys.push('KeyS');
  return keys;
}

/** Where to aim so as to come through a gate straight, and not only to its middle. */
function lineUp(n, share = 0.5, most = 90) {
  const g = n.gate, d = Math.hypot(g.x - n.at.x, g.y - n.at.y, g.z - n.at.z), back = d < 26 ? 0 : Math.min(d * share, most), flatly = Math.cos(g.pitch);
  return { x: g.x - Math.sin(g.heading) * flatly * back, y: g.y - Math.sin(g.pitch) * back, z: g.z - Math.cos(g.heading) * flatly * back };
}

/** Fold up until just above the gate's height, and pull out in time. */
function dive(n) {
  if (!n.goal) return [];
  const to = lineUp(n, 0.35, 60), steep = Math.atan2(n.goal.y - n.at.y, flat(n.at, n.goal)) < -0.35, keys = fly(n, to, n.flight.speed < 50);
  if (!steep) return keys;
  // At this speed the nose must follow the line closely, or the next gate goes by overhead
  const up = Math.atan2(to.y - n.at.y, flat(n.at, to)) - n.flight.pitch;
  return [...keys.filter((k) => k === 'KeyA' || k === 'KeyD'), ...(up < -0.08 ? ['KeyS'] : up > 0.05 ? ['KeyW'] : []), ...(up < 0.1 ? ['ShiftLeft'] : [])];
}

/** Round and round in the warm air, wings still, until high enough for the gate; then across. */
function soar(n) {
  if (!n.goal) return [];
  const d = flat(n.at, n.goal);
  if (n.at.y > n.goal.y + 4 || d > 75) return fly(n, { ...n.goal, y: n.at.y }, false);
  const ring = wrap(Math.atan2(n.goal.x - n.at.x, n.goal.z - n.at.z) - (Math.PI / 2) * Math.max(0, Math.min(1.6, 1 + (38 - d) / 38)) - n.flight.heading), more = Math.max(-1.1, Math.min(1.1, -ring * 1.6 - 0.5)) - n.flight.bank;
  return [...(more < -0.12 ? ['KeyA'] : more > 0.12 ? ['KeyD'] : []), ...(n.flight.speed > 17 ? ['KeyW'] : [])];
}

/** Keep on the rival's tail, fire when the nose is near, and roll when fire comes. */
function spar(n) {
  const foe = n.bout.rivals[0];
  if (!foe) return [];
  if (n.bout.incoming) return Math.floor(n.clock * 4) % 2 ? ['KeyQ'] : [];
  const keys = fly(n, foe, n.flight.speed < 40), off = Math.abs(wrap(Math.atan2(foe.x - n.at.x, foe.z - n.at.z) - n.flight.heading));
  return off < 0.45 && Math.floor(n.clock * 2) % 2 ? [...keys, 'KeyR'] : keys;
}

/** Off Vael's back: steer the fall, open the glider for the second gate, whistle when nothing is left to do. */
function leaping(n) {
  const tap = Math.floor(n.clock * 5) % 2;
  if (n.leap === 'called') return [];
  if (!n.goal) return tap ? ['KeyE'] : [];
  if (n.leap === 'glide') return fly(n, { ...n.goal, y: n.goal.y + flat(n.at, n.goal) * 0.04 }, false);
  if (n.run?.next > 0) return tap ? ['Space'] : [];
  // Forwards and sideways, as seen along the way that Kael faces
  const dx = n.goal.x - n.at.x, dz = n.goal.z - n.at.z, h = n.flight.heading, left = Math.max((n.at.y - n.goal.y) / Math.max(n.fall, 12), 0.4);
  const ahead = dx * Math.sin(h) + dz * Math.cos(h) - n.drift.ahead * left * 0.7, right = -dx * Math.cos(h) + dz * Math.sin(h) - n.drift.right * left * 0.7;
  return [...(ahead > 3 ? ['KeyS'] : ahead < -3 ? ['KeyW'] : []), ...(right > 3 ? ['KeyD'] : right < -3 ? ['KeyA'] : [])];
}

/** Go to the goal, and press what the hint asks for once there. */
export function follow(n) {
  if (n.phase !== 'playing') return [];
  if (n.flight && n.filmed && n.hint?.includes('KeyE')) return ['KeyE'];
  // A film that waits for a key: a strap to pull, a leap into the air
  if (n.filmed && !n.flight && n.hint) return Math.floor(n.clock * 4) % 2 ? ['KeyE', 'Space'].filter((k) => n.hint.includes(k)) : [];
  if (n.filmed) return [];
  if (n.leap && n.leap !== 'no') return leaping(n);
  if (n.part === 'won') return [];
  if (n.bout) return spar(n);
  // Hold what the hint asks for: wings spread to drink lightning, or fire
  if (n.flight && n.hint?.includes('KeyE') && !n.goal) return ['KeyE'];
  if (n.flight && n.hint?.includes('KeyR') && n.goal) return [...fly(n, n.goal, false), 'KeyR'];
  if (n.hint?.includes('KeyV') && flat(n.at, n.goal) < 125) return Math.floor(n.clock * 5) % 2 ? ['KeyV'] : [];
  if (n.course === 'dive') return dive(n);
  if (n.course === 'thermal') return soar(n);
  if (n.course === 'rings' && n.gate) return fly(n, lineUp(n, 0.25, 40), n.flight.speed < 40);
  if (n.flight) return n.goal ? fly(n, n.goal) : [];
  const reach = n.hint?.includes('KeyE') ? 3 : 1.4;
  if (n.goal && flat(n.at, n.goal) > reach) return walk(n, n.goal);
  return n.hint?.includes('KeyE') && Math.floor(n.clock * 4) % 2 ? ['KeyE'] : [];
}

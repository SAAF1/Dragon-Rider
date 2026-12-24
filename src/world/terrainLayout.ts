import type { Placement } from './assets';
import { ZONES } from './zones';

export type Formation =
  | 'stack_mesa' | 'stack_needle' | 'stack_wall' | 'stack_split' | 'spire'
  | 'isle_broad' | 'isle_shard' | 'isle_ridge' | 'arch_hero' | 'arch_small' | 'arch_sea' | 'glade' | 'ledge';

/** The hollow behind Skarhold's lowest fall. Its cleft and the low sun lie at -z. Sculpted ten times too large. */
export const GLADE = { position: [-1580, 100, 547] as [number, number, number], turn: 0.4 + Math.PI, scale: 0.1 };

/** The shelf under the sea arch where the storm egg lies: z points from the back wall into the opening, x along the wall. Sculpted four times too large. */
export const NEST_LEDGE = { position: [-1082.2, 238, 582.1] as [number, number, number], turn: Math.atan2(-Math.cos(0.5), Math.sin(0.5)), scale: 0.25 };

/** Half the width of the clear flight lane down the canyon, in metres. */
export const LANE = 88;
const HALF_PI = Math.PI / 2;

/**
 * Where every formation stands. reach says how far a formation extends sideways (towards +x or -x) once turned,
 * so canyon walls can be pushed right up to the lane without entering it.
 */
export function formationPlacements(
  reach: (name: Formation, turn: number, side: number) => number, random: () => number,
): Record<Formation, Placement[]> {
  const out: Record<Formation, Placement[]> = {
    stack_mesa: [], stack_needle: [], stack_wall: [], stack_split: [], spire: [],
    isle_broad: [], isle_shard: [], isle_ridge: [], arch_hero: [], arch_small: [], arch_sea: [], glade: [GLADE], ledge: [NEST_LEDGE],
  };
  const put = (name: Formation, position: [number, number, number], turn: number, scale: Placement['scale']) => out[name].push({ position, turn, scale });

  // Zone A: a canyon of sea stacks with a clear lane down the middle.
  const [ax, az] = ZONES.cloudsea.centre;
  const walls: Formation[] = ['stack_wall', 'stack_mesa', 'stack_wall', 'stack_split', 'stack_wall', 'stack_mesa', 'stack_wall', 'stack_needle', 'stack_mesa'];
  walls.forEach((_, i) => {
    for (const side of [-1, 1]) {
      const name = walls[(i + (side > 0 ? 3 : 0)) % walls.length]!;
      // Long walls stand along the canyon. Everything else may face any way.
      const turn = name === 'stack_wall' ? side * HALF_PI + (random() - 0.5) * 0.35 : random() * Math.PI * 2;
      const size = 0.85 + random() * 0.4;
      const x = side * (LANE + random() * 22 + reach(name, turn, -side) * size);
      put(name, [ax + x, 0, az + 640 - i * 185 + random() * 50], turn, [size, size * (0.85 + random() * 0.4), size]);
    }
  });
  const loose: Formation[] = ['stack_needle', 'stack_mesa', 'stack_needle', 'stack_split'];
  for (let i = 0; i < 22; i++) {
    const angle = random() * Math.PI * 2;
    const radius = 750 + random() * 1300;
    const size = 0.3 + random() * 0.65;
    const x = Math.cos(angle) * radius;
    const name = loose[i % loose.length]!;
    // Keep the lane's mouth and exit open too.
    if (Math.abs(x) < LANE + 160 * size) continue;
    put(name, [ax + x, 0, az + Math.sin(angle) * radius * 0.7], random() * Math.PI * 2, [size, size * (0.8 + random() * 0.5), size]);
  }

  // Zone B: Skarhold's spires, tall enough to carry the village from 250 m to 850 m.
  const [bx, bz] = ZONES.skarhold.centre;
  put('spire', [bx - 180, 0, bz - 40], 0.6, 1);
  put('spire', [bx + 190, 0, bz - 330], 2.5, [0.68, 0.83, 0.68]);
  put('spire', [bx - 330, 0, bz + 430], 4.3, [0.75, 0.74, 0.75]);
  put('stack_mesa', [bx + 420, 0, bz + 60], 1.2, [0.95, 1.8, 0.95]);
  put('stack_split', [bx + 620, 0, bz - 420], 0.4, [1.05, 1.95, 1.05]);
  put('stack_needle', [bx + 900, 0, bz - 120], 5.1, [0.9, 1.2, 0.9]);
  put('arch_sea', [bx + 330, -6, bz + 330], 0.5, 1);

  // Zone C: the Lumen Arches.
  const [cx, cz] = ZONES.arches.centre;
  put('arch_hero', [cx, 1015, cz - 20], 0.06, 1);
  put('arch_small', [cx - 230, 1150, cz - 700], -0.35, 1.25);
  put('isle_broad', [cx + 60, 1175, cz - 1050], 1.1, 1.35);
  const isles: Formation[] = ['isle_shard', 'isle_broad', 'isle_ridge', 'isle_shard'];
  for (let i = 0; i < 16; i++) {
    // Skip the southern quarter so nothing hangs in front of the hero arch.
    const angle = Math.PI * (0.75 + random() * 1.5);
    const radius = 620 + random() * 850;
    const size = 0.3 + random() ** 2 * 0.85;
    put(isles[i % isles.length]!, [cx + Math.cos(angle) * radius, 740 + random() * 700, cz - 400 + Math.sin(angle) * radius * 0.8], random() * Math.PI * 2, size);
  }

  // Zone D: isles under the academy's rim.
  const [dx, dz] = ZONES.academy.centre;
  put('isle_broad', [dx - 520, 1560, dz + 260], 0.3, 1.5);
  put('isle_ridge', [dx + 520, 1560, dz + 260], 2.2, 1.5);
  put('isle_broad', [dx, 1500, dz - 330], 3.6, 2.4);

  // Zone E: frozen peaks. The beacon stands on the first isle's tower, which is 34 m off the isle's centre.
  const [ex, ez] = ZONES.crown.centre;
  put('isle_broad', [ex + 34 * 1.3, 2158 - 74 * 1.3, ez + 14 * 1.3], 0, 1.3);
  put('isle_shard', [ex - 620, 2080, ez - 420], 1.9, 1.9);
  put('isle_ridge', [ex + 680, 2060, ez - 700], 0.7, 1.4);
  return out;
}

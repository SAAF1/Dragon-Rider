import { Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { GROVES } from '../src/world/glade';
import { GLADE, NEST_LEDGE } from '../src/world/terrainLayout';

describe('Lumen-Moss', () => {
  it('grows where the two hollows are, and round both nests', () => {
    expect(GROVES).toHaveLength(2);
    for (const [i, { position }] of [GLADE, NEST_LEDGE].entries()) {
      const { matrix, seats } = GROVES[i]!;
      expect(seats.length).toBeLessThanOrEqual(6);
      for (const [x, y, z, reach, light] of seats) {
        expect(new Vector3(x, y, z).applyMatrix4(matrix).distanceTo(new Vector3(...position))).toBeLessThan(45);
        expect(reach).toBeGreaterThan(0);
        expect(light).toBeGreaterThan(0);
      }
    }
  });
});

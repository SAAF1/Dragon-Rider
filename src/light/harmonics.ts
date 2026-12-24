import type { Rgb } from './sky';

/** Nine numbers per colour that hold how brightly a place is lit from every side at once, blurred as a matt surface sees it. */
export type Glow = Float32Array; // 9 x RGB

/** What each of the nine numbers is multiplied by, for a surface that faces x, y, z. Keep in step with surroundings.ts. */
export function basis(x: number, y: number, z: number): number[] {
  return [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y];
}
// Squared size of each basis function, and how much of it survives the blur of a cosine
const SCALE = [
  [1 / (4 * Math.PI), Math.PI],
  ...[0, 0, 0].map(() => [3 / (4 * Math.PI), (2 * Math.PI) / 3]),
  ...[15, 15, 5 / 4, 15, 15 / 4].map((s) => [s / (4 * Math.PI), Math.PI / 4]),
].map(([size, blur]) => size! * blur!);

export const noGlow = (): Glow => new Float32Array(27);

/** Add light of this brightness from a patch of sky or ground: a direction and the solid angle it fills. */
export function shine(glow: Glow, x: number, y: number, z: number, light: Rgb, angle: number): void {
  basis(x, y, z).forEach((b, i) => {
    for (let k = 0; k < 3; k++) glow[i * 3 + k]! += light[k]! * b * angle * SCALE[i]!;
  });
}

/** Light arriving at a surface that faces this way. */
export function arriving(glow: Glow, x: number, y: number, z: number): Rgb {
  const out: Rgb = [0, 0, 0];
  basis(x, y, z).forEach((b, i) => {
    for (let k = 0; k < 3; k++) out[k]! += glow[i * 3 + k]! * b;
  });
  return out;
}

/** Directions spread evenly over the ball. */
export function directions(count: number): [number, number, number][] {
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * i + 1) / count, r = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  });
}

/**
 * The light of a real sky: sunlight crossing air that scatters blue, haze that scatters white and ozone that swallows yellow.
 * Everything that is lit in the game takes its colour from here, for any height of the sun and any weather.
 * After Hillaire, "A Scalable and Production Ready Sky and Atmosphere Rendering Technique" (2020). Lengths in kilometres. Colours are linear RGB.
 */
export type Rgb = [number, number, number];

export interface Air {
  /** Sine of the sun's height above the horizon. */
  sun: number;
  /** Dust and moisture: 1 on a clear day, 10 in thick haze. */
  haze: number;
}

const GROUND = 6360, TOP = 6460;
const BLUE: Rgb = [0.005802, 0.013558, 0.0331];
// Moisture and salt throw back nine tenths of the light they catch. Only soot would swallow it
// Ozone over the whole width of a screen's red, green and blue. The usual figures are for 680 nm, a red that no screen has: with them, dusk turns violet instead of blue
const HAZE_SCATTER = 0.0052, HAZE_ABSORB = 0.0005, OZONE: Rgb = [0.0017, 0.0018, 0.0001];
/** What the ground sends back up. Sea and cloud: brighter than bare sea, darker than cloud. */
const GROUND_ALBEDO = 0.35;
/** Sunlight above the air, on the scale where a white wall in full sun is about as bright as 1. */
export const SUN_POWER = 6;

const blueAt = (h: number) => Math.exp(-h / 8), hazeAt = (h: number) => Math.exp(-h / 1.2), ozoneAt = (h: number) => Math.max(0, 1 - Math.abs(h - 25) / 15);

/** Distance to the top of the air, or to the ground if that comes first, from height h looking up at an angle with this sine. */
function reach(h: number, up: number): { far: number; ground: boolean } {
  const r = GROUND + h, b = r * up;
  const toGround = b * b - (r * r - GROUND * GROUND);
  if (up < 0 && toGround > 0) return { far: Math.max(0, -b - Math.sqrt(toGround)), ground: true };
  return { far: -b + Math.sqrt(Math.max(0, b * b - (r * r - TOP * TOP))), ground: false };
}

const heightAlong = (h: number, up: number, t: number) => {
  const r = GROUND + h;
  return Math.sqrt(r * r + t * t + 2 * r * t * up) - GROUND;
};

/** Share of light that survives the way from the top of the air to height h, arriving from an angle with this sine. */
export function survives(h: number, up: number, haze: number, out: Rgb = [0, 0, 0]): Rgb {
  const { far, ground } = reach(h, up);
  if (ground) return (out[0] = out[1] = out[2] = 0, out);
  let blue = 0, dust = 0, ozone = 0;
  const STEPS = 24;
  for (let i = 0; i < STEPS; i++) {
    // Steps grow with distance: most of the air is near the ground
    const a = (i / STEPS) ** 2 * far, b = ((i + 1) / STEPS) ** 2 * far, at = heightAlong(h, up, (a + b) / 2);
    blue += blueAt(at) * (b - a); dust += hazeAt(at) * (b - a); ozone += ozoneAt(at) * (b - a);
  }
  for (let k = 0; k < 3; k++) out[k] = Math.exp(-BLUE[k]! * blue - (HAZE_SCATTER + HAZE_ABSORB) * haze * dust - OZONE[k]! * ozone);
  return out;
}

const HEIGHTS = 16, SINES = 48;
/** Survival for every height and angle of the sun, worked out once per haze. */
class SurvivalTable {
  private readonly cells = new Float32Array(HEIGHTS * SINES * 3);
  constructor(haze: number) {
    const one: Rgb = [0, 0, 0];
    for (let i = 0; i < HEIGHTS; i++) {
      for (let j = 0; j < SINES; j++) this.cells.set(survives((i / (HEIGHTS - 1)) ** 2 * 60, SurvivalTable.sine(j / (SINES - 1)), haze, one), (i * SINES + j) * 3);
    }
  }
  private static sine(x: number): number {
    return x * x * 1.15 - 0.15;
  }
  read(h: number, up: number, out: Rgb): void {
    const i = Math.min(Math.sqrt(Math.max(h, 0) / 60) * (HEIGHTS - 1), HEIGHTS - 1.001), j = Math.min(Math.sqrt(Math.max(0, (up + 0.15) / 1.15)) * (SINES - 1), SINES - 1.001);
    const a = Math.floor(i), b = Math.floor(j), u = i - a, v = j - b, at = (a * SINES + b) * 3, c = this.cells;
    for (let k = 0; k < 3; k++) {
      out[k] = (c[at + k]! * (1 - v) + c[at + 3 + k]! * v) * (1 - u) + (c[at + SINES * 3 + k]! * (1 - v) + c[at + SINES * 3 + 3 + k]! * v) * u;
    }
  }
}

const SLOPES = 10, UPS = 8;
/** Light that has bounced more than once inside the air, per height and height of the sun. */
class ManyBounces {
  private readonly cells = new Float32Array(UPS * UPS * 3);
  constructor(haze: number, sun: SurvivalTable) {
    const s: Rgb = [0, 0, 0];
    for (let i = 0; i < UPS; i++) {
      for (let j = 0; j < UPS; j++) {
        const h = (i / (UPS - 1)) ** 2 * 60, sunUp = (j / (UPS - 1)) * 1.2 - 0.2;
        const second: Rgb = [0, 0, 0], again: Rgb = [0, 0, 0];
        // Every direction at one height is alike here, so one per height will do
        for (let d = 0; d < SLOPES; d++) {
          const up = 1 - (2 * d + 1) / SLOPES;
          const { far, ground } = reach(h, up), left: Rgb = [1, 1, 1], STEPS = 12;
          for (let n = 0; n < STEPS; n++) {
            const step = far / STEPS, at = heightAlong(h, up, (n + 0.5) * step), blue = blueAt(at), dust = hazeAt(at) * haze;
            sun.read(at, sunUp, s);
            for (let k = 0; k < 3; k++) {
              const scatter = BLUE[k]! * blue + HAZE_SCATTER * dust, lost = scatter + HAZE_ABSORB * dust + OZONE[k]! * ozoneAt(at);
              const share = (left[k]! * (1 - Math.exp(-lost * step))) / Math.max(lost, 1e-9);
              second[k]! += (scatter * share * s[k]!) / (4 * Math.PI);
              again[k]! += scatter * share;
              left[k]! *= Math.exp(-lost * step);
            }
          }
          if (ground) {
            sun.read(0, sunUp, s);
            for (let k = 0; k < 3; k++) second[k]! += (left[k]! * s[k]! * Math.max(sunUp, 0) * GROUND_ALBEDO) / Math.PI;
          }
        }
        for (let k = 0; k < 3; k++) this.cells[(i * UPS + j) * 3 + k] = second[k]! / SLOPES / (1 - Math.min(again[k]! / SLOPES, 0.95));
      }
    }
  }
  read(h: number, sunUp: number, out: Rgb): void {
    const i = Math.min(Math.sqrt(Math.max(h, 0) / 60) * (UPS - 1), UPS - 1.001), j = Math.min(Math.max((sunUp + 0.2) / 1.2, 0) * (UPS - 1), UPS - 1.001);
    const a = Math.floor(i), b = Math.floor(j), u = i - a, v = j - b, at = (a * UPS + b) * 3, c = this.cells;
    for (let k = 0; k < 3; k++) {
      out[k] = (c[at + k]! * (1 - v) + c[at + 3 + k]! * v) * (1 - u) + (c[at + UPS * 3 + k]! * (1 - v) + c[at + UPS * 3 + 3 + k]! * v) * u;
    }
  }
}

/** Air of one haziness. Making one takes a few milliseconds, so keep it while the haze stays the same. */
export class Sky {
  private readonly table: SurvivalTable;
  private readonly bounces: ManyBounces;

  constructor(readonly haze: number) {
    this.table = new SurvivalTable(haze);
    this.bounces = new ManyBounces(haze, this.table);
  }

  /** Sunlight that reaches a surface facing the sun near the ground. */
  sunlight(sun: number, out: Rgb = [0, 0, 0]): Rgb {
    survives(0.3, Math.max(sun, -0.02), this.haze, out);
    for (let k = 0; k < 3; k++) out[k]! *= SUN_POWER;
    return out;
  }

  /** Brightness of the sky towards one direction: up is the sine of its height, and toSun the cosine of its angle to the sun. */
  radiance(sun: number, up: number, toSun: number, out: Rgb): Rgb {
    const h = 0.3, { far } = reach(h, Math.max(up, 0.002)), STEPS = 22;
    const g = 0.76, blueLobe = (3 / (16 * Math.PI)) * (1 + toSun * toSun);
    const hazeLobe = ((3 / (8 * Math.PI)) * (1 - g * g) * (1 + toSun * toSun)) / ((2 + g * g) * (1 + g * g - 2 * g * toSun) ** 1.5);
    const s: Rgb = [0, 0, 0], many: Rgb = [0, 0, 0];
    let l0 = 1, l1 = 1, l2 = 1;
    out[0] = out[1] = out[2] = 0;
    for (let n = 0; n < STEPS; n++) {
      const a = (n / STEPS) ** 2 * far, step = ((n + 1) / STEPS) ** 2 * far - a, t = a + step * 0.4;
      const at = heightAlong(h, Math.max(up, 0.002), t), blue = blueAt(at), dust = hazeAt(at) * this.haze, ozone = ozoneAt(at);
      this.table.read(at, sun, s);
      this.bounces.read(at, sun, many);
      for (let k = 0; k < 3; k++) {
        const b = BLUE[k]! * blue, d = HAZE_SCATTER * dust, lost = b + d + HAZE_ABSORB * dust + OZONE[k]! * ozone;
        const gone = Math.exp(-lost * step), left = k === 0 ? l0 : k === 1 ? l1 : l2;
        out[k]! += ((left * (1 - gone)) / Math.max(lost, 1e-9)) * (s[k]! * (b * blueLobe + d * hazeLobe) + many[k]! * (b + d));
        if (k === 0) l0 = left * gone; else if (k === 1) l1 = left * gone; else l2 = left * gone;
      }
    }
    for (let k = 0; k < 3; k++) out[k]! *= SUN_POWER;
    return out;
  }
}

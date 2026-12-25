import type { Turns } from './flight';

type Joint = readonly [number, number, number];
type Fold = Readonly<Record<'shoulder' | 'elbow' | 'wrist', Joint> & { fingers: readonly Joint[] }>;
/**
 * How far the joints of the left wing turn, in degrees, to lay it along the flank: the arm drawn in, the fingers one below the other like a closed fan that
 * stands upright, and the skin in pleats between them. Turned about the vertical alone the wing would stay as flat as a table and stick out.
 */
const FOLDS = {
  /** The hatchling's own body, whose wings rest half folded. The first two bones of its hand lie in one strut and turn as one. */
  young: { shoulder: [-17, 24.6, -5.2], elbow: [35.7, -39.8, 4], wrist: [-13, 17.8, -16.8], fingers: [[6, 6.1, -0.9], [6, 6.1, -0.9], [0, 0, 0], [-0.7, -6.6, 4.9], [8, -11.8, 13.6]] },
  /** Every grown dragon, on its feet. */
  grown: { shoulder: [-7.3, 50.4, 10.4], elbow: [-6.4, -89.1, 0.3], wrist: [11.6, 95.1, -22.6], fingers: [[-15.3, 33.0, 12.1], [-2.9, 18.1, 10.0], [0.0, 0.0, 0.0], [-10.9, -27.0, -7.1], [-30.3, -63.7, 9.2]] },
  /** The same with its belly on the ground: the fingers lie flatter, or they would go through it. */
  lying: { shoulder: [-5.4, 49.3, 2.6], elbow: [5.3, -87.1, -4.3], wrist: [3.8, 92.7, -15.5], fingers: [[-11.0, 32.6, 5.5], [-2.2, 16.9, 5.9], [0.0, 0.0, 0.0], [-5.6, -25.5, -4.0], [-15.0, -58.0, 4.1]] },
} satisfies Record<string, Fold>;

/** Fold both wings. share: 0 open, 1 folded. more: degrees that the shoulders, and all joints further out, are lifted by. */
export function foldWings(turns: Turns, how: keyof typeof FOLDS, share: number, more: { shoulder?: number; beat?: number; sweep?: readonly [number, number, number]; spread?: number } = {}, down = 0): void {
  const { shoulder = 0, beat = 0, sweep = [0, 0, 0], spread = 0 } = more, fold: Fold = FOLDS[how], low: Fold = FOLDS.lying;
  const put = (name: string, a: Joint, b: Joint, y: number, z: number) => {
    const [i, j, k] = [0, 1, 2].map((n) => (a[n]! + (b[n]! - a[n]!) * down) * share) as [number, number, number];
    turns[`${name}_L`] = [i, j + y, k + z];
    turns[`${name}_R`] = [i, -j - y, -k - z];
  };
  put('wing_shoulder', fold.shoulder, low.shoulder, sweep[0], shoulder);
  put('wing_elbow', fold.elbow, low.elbow, sweep[1], beat);
  put('wing_wrist', fold.wrist, low.wrist, sweep[2], beat);
  fold.fingers.forEach((f, n) => put(`wing_finger_${n + 1}`, f, low.fingers[n]!, (n - 2) * spread, beat / 2));
}

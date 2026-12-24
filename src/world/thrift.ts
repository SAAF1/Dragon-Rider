/**
 * Keeps the picture within its triangles. When faces and dragons fill it, the grass thins and the cliffs further off get
 * simpler; when there is room again both grow back, too slowly to see.
 */
const MOST = 615_000, ROOM = 520_000, LEAST = 0.3;
/** Triangles that go when share falls from 1 to 0, roughly. */
const WORTH = 150_000;

export const THRIFT = {
  /** How much of their usual triangles grass and near rock may use, from LEAST to 1. */
  share: 1,
  /** Tell it what the last picture cost. */
  spent(triangles: number): void {
    if (triangles > MOST) this.share = Math.max(LEAST, this.share - (triangles - (MOST - 25_000)) / WORTH);
    else if (triangles < ROOM) this.share = Math.min(1, this.share + 0.003);
  },
};

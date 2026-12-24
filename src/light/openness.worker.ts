import { buildRock, measureOpenness, measureSun, type Grid, type Rock, type Triangles } from './openness';

export type Question = { triangles: Triangles; fine: Grid; grid: Grid } | { sun: [number, number, number] };
export type Answer = { openness: Uint8Array } | { sunlit: Uint8Array };

let rock: Rock | undefined, grid: Grid | undefined;
self.onmessage = ({ data }: MessageEvent<Question>) => {
  const reply = (answer: Answer) => (self as unknown as { postMessage(m: Answer): void }).postMessage(answer);
  if ('triangles' in data) {
    rock = buildRock(data.triangles, data.fine);
    grid = data.grid;
    reply({ openness: measureOpenness(rock, grid) });
  } else if (rock && grid) reply({ sunlit: measureSun(rock, grid, data.sun) });
};

import { AudioEngine } from './engine';

/** The game's one sound engine. src/README.md shows how to use it. */
export const audio = new AudioEngine();
export type { Egg, Lasting } from './engine';
export type { Call, LoopName, Mood, OnceName, Stage } from './bank';

import { AudioEngine } from './engine';


/** The game's one sound engine. src/README.md shows how to use it. */
export const audio = new AudioEngine();
export type { Change, Egg, Lasting } from './engine';
export type { Space } from './mixer';
export type { Call, LoopName, Mood, OnceName, Stage } from './bank';

declare global {
  /** For tests/record.mjs: the parts of the mix. */
  interface Window { __TAP__?: () => Record<string, AudioNode> | undefined }
}

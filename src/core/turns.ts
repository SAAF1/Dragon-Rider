import { DefaultLoadingManager } from 'three/webgpu';

/** How many files are fetched and unpacked at once. Each is in memory two or three times over while that happens: as it came, taken apart, and unpacked. */
const AT_ONCE = 6;
let going = 0;
const waiting: (() => void)[] = [];

/** Do some loading when it is its turn. It must not itself wait for anything that comes through here. url: counts towards how far loading has come from now on, and not only from when its turn comes. */
export async function inTurn<T>(url: string, work: () => Promise<T>): Promise<T> {
  DefaultLoadingManager.itemStart(url);
  if (going >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else going++;
  try {
    return await work();
  } finally {
    DefaultLoadingManager.itemEnd(url);
    // Whoever waits takes over this place
    const next = waiting.shift();
    if (next) next();
    else going--;
  }
}

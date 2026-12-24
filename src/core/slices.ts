/** Work that would hold up the picture, cut into pieces: each yield is a place where it may rest. */
export type Work = Generator<unknown, void, void>;

/** Nobody is looking: work may take all the time there is. */
export const RUSH = { on: false };
/** Milliseconds of work in one picture. */
const PIECE = 4, LONG_PIECE = 60;

const nextPicture = () => new Promise<void>((go) => {
  // Hidden pages draw no pictures, and in a rush there is none to wait for
  if (RUSH.on || typeof requestAnimationFrame === 'undefined' || document.hidden) setTimeout(go, 0);
  else requestAnimationFrame(() => setTimeout(go, 0));
});

/** Do some work behind the running game. */
export async function bySlices(work: Work): Promise<void> {
  for (;;) {
    await nextPicture();
    const until = performance.now() + (RUSH.on ? LONG_PIECE : PIECE);
    do if (work.next().done) return; while (performance.now() < until);
  }
}

/** Do it now, in one go. */
export function atOnce<T>(work: Generator<unknown, T, void>): T {
  for (;;) {
    const { done, value } = work.next();
    if (done) return value as T;
  }
}

/**
 * Lets the page believe that it holds the mouse. Chrome without a window makes some 60 000 false mouse events a second while a page really holds it, even an
 * empty one, and keeps them until it next tidies up: 1 to 2 GB within a minute. Chrome with a window does no such thing. Call before the page is opened.
 */
export const pretendMouse = (page) => page.addInitScript(() => {
  let held = null;
  const change = (to) => { if (held !== to) { held = to; queueMicrotask(() => document.dispatchEvent(new Event('pointerlockchange'))); } };
  Object.defineProperty(Document.prototype, 'pointerLockElement', { get: () => held });
  Element.prototype.requestPointerLock = async function () { change(this); };
  Document.prototype.exitPointerLock = () => change(null);
});

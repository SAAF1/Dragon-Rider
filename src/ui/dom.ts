import { t, type CopyKey } from '../core/copy';

/** Create an element. Text can only come from a copy key, so prose cannot be hardcoded here. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, className = '', key?: CopyKey, ...children: Node[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (key) node.textContent = t(key);
  node.append(...children);
  return node;
}

export function button(key: CopyKey, onClick?: () => void): HTMLButtonElement {
  const node = el('button', '', key);
  node.type = 'button';
  if (onClick) node.addEventListener('click', onClick);
  else node.disabled = true;
  return node;
}

/** Words that are data and not prose: a name from a list of sources, a number, a key's cap. */
export function words<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text: string): HTMLElementTagNameMap[K] {
  const node = el(tag, className);
  node.textContent = text;
  return node;
}

/** Describe an element to those who cannot see it. */
export function named<T extends Element>(node: T, key: CopyKey): T {
  node.setAttribute('aria-label', t(key));
  return node;
}

export function svg(box: string, className: string, ...paths: { d: string; className?: string }[]): SVGSVGElement {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('viewBox', box);
  node.setAttribute('aria-hidden', 'true');
  node.setAttribute('class', className);
  for (const { d, className: kind } of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    if (kind) path.setAttribute('class', kind);
    node.append(path);
  }
  return node;
}

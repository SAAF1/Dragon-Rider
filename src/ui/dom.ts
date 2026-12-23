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

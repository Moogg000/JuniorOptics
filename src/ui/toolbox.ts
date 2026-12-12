/** 左侧光学工具库 */
import type { ElementKind } from '../engine/elements.js';
import { elementLabel } from '../engine/elements.js';

export const TOOL_ORDER: ElementKind[] = [
  'convex-lens', 'concave-lens', 'plano-convex', 'plano-concave',
  'plane-mirror', 'concave-mirror', 'convex-mirror',
  'glass-block', 'prism',
  'point-source', 'fan-source', 'parallel-source', 'f-source', 'screen',
];

export function buildToolbox(container: HTMLElement, onAdd: (kind: ElementKind) => void): void {
  container.innerHTML = '';
  for (const kind of TOOL_ORDER) {
    const li = document.createElement('li');
    li.textContent = elementLabel(kind);
    li.dataset.tool = kind;
    li.addEventListener('click', () => onAdd(kind));
    container.appendChild(li);
  }
}

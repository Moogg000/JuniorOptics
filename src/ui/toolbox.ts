/** 左侧光学工具库 */
import type { ElementKind } from '../engine/elements.js';
import { elementLabel } from '../engine/elements.js';

export const TOOL_GROUPS: Array<{ title: string; tools: ElementKind[] }> = [
  { title: '透镜', tools: ['convex-lens', 'concave-lens', 'plano-convex', 'plano-concave'] },
  { title: '面镜', tools: ['plane-mirror', 'concave-mirror', 'convex-mirror'] },
  { title: '透明介质', tools: ['glass-block', 'prism'] },
  { title: '光源', tools: ['point-source', 'fan-source', 'parallel-source', 'f-source'] },
  { title: '观察', tools: ['screen'] },
];

export function buildToolbox(container: HTMLElement, onAdd: (kind: ElementKind) => void): void {
  container.innerHTML = '';
  for (const group of TOOL_GROUPS) {
    const section = document.createElement('section');
    section.className = 'tool-group';
    const heading = document.createElement('h3');
    heading.textContent = group.title;
    const list = document.createElement('ul');
    for (const kind of group.tools) {
      const li = document.createElement('li');
      li.textContent = elementLabel(kind);
      li.dataset.tool = kind;
      li.addEventListener('click', () => onAdd(kind));
      list.appendChild(li);
    }
    section.append(heading, list);
    container.appendChild(section);
  }
}

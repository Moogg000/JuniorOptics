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
  for (const [index, group] of TOOL_GROUPS.entries()) {
    const section = document.createElement('section');
    section.className = 'tool-group';
    const heading = document.createElement('button');
    heading.className = 'tool-group-toggle';
    heading.type = 'button';
    const expanded = index === 0 || group.title === '光源';
    heading.setAttribute('aria-expanded', String(expanded));
    heading.innerHTML = `<span>${group.title}</span><span class="tool-group-count">${group.tools.length}</span><span class="tool-group-chevron">⌄</span>`;
    const list = document.createElement('ul');
    list.hidden = !expanded;
    for (const kind of group.tools) {
      const li = document.createElement('li');
      const icon = kind.includes('lens') ? '◐' : kind.includes('mirror') ? '│' : kind === 'prism' ? '△' : kind.includes('source') ? '✦' : kind === 'screen' ? '▯' : '▭';
      li.innerHTML = `<span aria-hidden="true">${icon}</span>&nbsp;${elementLabel(kind)}`;
      li.dataset.tool = kind;
      li.addEventListener('click', () => onAdd(kind));
      list.appendChild(li);
    }
    heading.addEventListener('click', () => {
      const open = list.hidden;
      list.hidden = !open;
      heading.setAttribute('aria-expanded', String(open));
    });
    section.append(heading, list);
    container.appendChild(section);
  }
}

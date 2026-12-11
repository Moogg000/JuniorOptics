// 几何光学实验室 · 入口（骨架版）
// 坐标系：物理单位 cm，1cm = 20px，原点在工作台中心，x 向右，y 向上。

const SCALE = 20;          // px / cm
const VIEW_W = 800;
const VIEW_H = 600;
const CX = VIEW_W / 2;
const CY = VIEW_H / 2;
const SNAP = 0.5;          // 吸附阈值（cm）
const SVG_NS = 'http://www.w3.org/2000/svg';

const svg = document.getElementById('workbench') as SVGSVGElement;
const gridGroup = document.getElementById('grid') as SVGGElement;
const elementsGroup = document.getElementById('elements') as SVGGElement;
const axisLine = document.getElementById('main-axis') as SVGLineElement;
const coordEl = document.getElementById('coord') as HTMLSpanElement;
const snapHintEl = document.getElementById('snap-hint') as HTMLSpanElement;
const paramsEl = document.getElementById('params') as HTMLDivElement;
const calcEl = document.getElementById('calc') as HTMLDivElement;
const toolList = document.getElementById('tool-list') as HTMLUListElement;

interface Cm { x: number; y: number; }

function toPx(p: Cm): { px: number; py: number } {
  return { px: CX + p.x * SCALE, py: CY - p.y * SCALE };
}

function toCm(px: number, py: number): Cm {
  return { x: (px - CX) / SCALE, y: (CY - py) / SCALE };
}

function eventToCm(e: PointerEvent): Cm {
  const r = svg.getBoundingClientRect();
  const px = (e.clientX - r.left) * (VIEW_W / r.width);
  const py = (e.clientY - r.top) * (VIEW_H / r.height);
  return toCm(px, py);
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

function drawGrid(): void {
  for (let x = 0; x <= VIEW_W; x += SCALE) {
    const major = x % (SCALE * 5) === 0;
    gridGroup.appendChild(svgEl('line', {
      x1: String(x), y1: '0', x2: String(x), y2: String(VIEW_H),
      class: major ? 'grid major' : 'grid',
    }));
  }
  for (let y = 0; y <= VIEW_H; y += SCALE) {
    const major = y % (SCALE * 5) === 0;
    gridGroup.appendChild(svgEl('line', {
      x1: '0', y1: String(y), x2: String(VIEW_W), y2: String(y),
      class: major ? 'grid major' : 'grid',
    }));
  }
}

interface ElementState {
  id: string;
  kind: string;
  pos: Cm;
  params: Record<string, number>;
}

const elements: ElementState[] = [];
let seq = 0;
let selectedId: string | null = null;
let draggingId: string | null = null;
const dragOffset: Cm = { x: 0, y: 0 };

function findByEventId(id: string): ElementState | undefined {
  return elements.find((e) => e.id === id);
}

/** 吸附：先吸到主光轴（y=0），再吸到原点（0,0）。 */
function snapToAxis(p: Cm): { pos: Cm; snapped: 'axis' | 'origin' | null } {
  let { x, y } = p;
  let snapped: 'axis' | 'origin' | null = null;
  if (Math.abs(y) <= SNAP) {
    y = 0;
    snapped = 'axis';
  }
  if (Math.abs(x) <= SNAP && Math.abs(y) <= SNAP) {
    x = 0;
    snapped = 'origin';
  }
  return { pos: { x, y }, snapped };
}

function renderElement(state: ElementState): SVGGElement {
  const g = svgEl('g', { class: 'element', 'data-id': state.id });
  const { px, py } = toPx(state.pos);
  g.setAttribute('transform', `translate(${px} ${py})`);

  if (state.kind === 'convex-lens' || state.kind === 'concave-lens') {
    const ry = ((state.params.D ?? 6) * SCALE) / 2;
    g.appendChild(svgEl('ellipse', { class: 'body', cx: '0', cy: '0', rx: '8', ry: String(ry) }));
    g.appendChild(svgEl('circle', { class: 'handle', cx: '0', cy: '0', r: '3' }));
  } else {
    g.appendChild(svgEl('rect', {
      class: 'body', x: '-20', y: '-20', width: '40', height: '40', rx: '4',
    }));
  }
  return g;
}

function placeElement(state: ElementState): void {
  const g = elementsGroup.querySelector(`[data-id="${state.id}"]`);
  if (!g) return;
  const { px, py } = toPx(state.pos);
  g.setAttribute('transform', `translate(${px} ${py})`);
}

const PARAM_META: Record<string, { label: string; min: number; max: number; step: number }> = {
  f: { label: '焦距 f (cm)', min: -30, max: 30, step: 0.5 },
  D: { label: '口径 D (cm)', min: 2, max: 12, step: 0.5 },
  n: { label: '折射率 n', min: 1, max: 2.5, step: 0.01 },
};

function renderInspector(state: ElementState): void {
  const sliders = Object.entries(state.params).map(([key, val]) => {
    const meta = PARAM_META[key] ?? { label: key, min: 0, max: 100, step: 1 };
    return `<label class="slider"><span>${meta.label}</span>
      <input type="range" data-key="${key}" min="${meta.min}" max="${meta.max}" step="${meta.step}" value="${val}" />
      <em>${val}</em></label>`;
  }).join('');
  paramsEl.innerHTML = `<h3>${state.kind}</h3>${sliders || '<p class="hint">该元件暂无参数</p>'}`;
  calcEl.innerHTML = '<p class="hint">计算过程将在后续版本接入光学引擎。</p>';
}

function select(id: string): void {
  selectedId = id;
  elementsGroup.querySelectorAll('.element').forEach((n) => n.classList.remove('selected'));
  const g = elementsGroup.querySelector(`[data-id="${id}"]`);
  g?.classList.add('selected');
  const state = findByEventId(id);
  if (state) renderInspector(state);
}

function defaultParams(kind: string): Record<string, number> {
  switch (kind) {
    case 'convex-lens': return { f: 10, D: 6 };
    case 'concave-lens': return { f: -10, D: 6 };
    default: return {};
  }
}

function addElement(kind: string): ElementState {
  const state: ElementState = {
    id: `el-${++seq}`,
    kind,
    pos: { x: 0, y: 0 },
    params: defaultParams(kind),
  };
  elements.push(state);
  elementsGroup.appendChild(renderElement(state));
  select(state.id);
  return state;
}

// 工具库点击添加
toolList.addEventListener('click', (e) => {
  const li = (e.target as Element).closest('li');
  const kind = li?.getAttribute('data-tool');
  if (kind) addElement(kind);
});

// 拖拽 + 吸附
elementsGroup.addEventListener('pointerdown', (e: PointerEvent) => {
  const target = (e.target as Element).closest('.element') as SVGGElement | null;
  const id = target?.getAttribute('data-id');
  const state = id ? findByEventId(id) : undefined;
  if (!state) return;
  draggingId = state.id;
  const cm = eventToCm(e);
  dragOffset.x = state.pos.x - cm.x;
  dragOffset.y = state.pos.y - cm.y;
  try { target?.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  select(state.id);
});

window.addEventListener('pointermove', (e: PointerEvent) => {
  const cm = eventToCm(e);
  coordEl.textContent = `坐标：(${cm.x.toFixed(1)}, ${cm.y.toFixed(1)}) cm`;
  if (!draggingId) return;
  const state = findByEventId(draggingId);
  if (!state) return;
  const raw = { x: cm.x + dragOffset.x, y: cm.y + dragOffset.y };
  const { pos, snapped } = snapToAxis(raw);
  state.pos = pos;
  placeElement(state);
  axisLine.classList.toggle('active', snapped !== null);
  snapHintEl.textContent =
    snapped === 'origin' ? '已吸附到原点' : snapped === 'axis' ? '已吸附到主光轴' : '';
});

window.addEventListener('pointerup', () => {
  draggingId = null;
  axisLine.classList.remove('active');
  snapHintEl.textContent = '';
});

// 参数滑块
paramsEl.addEventListener('input', (e) => {
  const input = e.target as HTMLInputElement;
  if (input.type !== 'range' || !selectedId) return;
  const state = findByEventId(selectedId);
  if (!state) return;
  const key = input.dataset.key;
  if (!key) return;
  state.params[key] = Number(input.value);
  const em = input.parentElement?.querySelector('em');
  if (em) em.textContent = input.value;
  // D 变化会影响透镜外形，重绘该元件
  const g = elementsGroup.querySelector(`[data-id="${state.id}"]`);
  if (g) {
    const fresh = renderElement(state);
    g.replaceWith(fresh);
    select(state.id);
  }
});

// 初始化
drawGrid();
addElement('convex-lens');
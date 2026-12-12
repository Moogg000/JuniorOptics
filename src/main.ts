/** 几何光学实验室 · 主入口 */
import type { ElementKind, OpticalElement } from './engine/elements.js';
import { defaultParams } from './engine/elements.js';
import type { Vec2 } from './engine/vector.js';
import { traceScene } from './engine/trace.js';
import { computeImages } from './engine/image.js';
import type { ImageMarker } from './engine/image.js';
import { encodeScene, decodeScene, nextId } from './engine/scene.js';
import { createElementNode } from './render/elementViews.js';
import {
  SCALE, toPx, drawGrid, drawSegments, drawImages, drawScreenHits, clearGroup,
} from './render/sceneRenderer.js';
import { buildToolbox } from './ui/toolbox.js';
import { renderInspector, renderCalc } from './ui/inspector.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const svg = document.getElementById('workbench') as SVGSVGElement;
const elementsGroup = document.getElementById('elements') as SVGGElement;
const raysGroup = document.getElementById('rays') as SVGGElement;
const imagesGroup = document.getElementById('images') as SVGGElement;
const screenGroup = document.getElementById('screen-hits') as SVGGElement;
const ghostGroup = document.getElementById('ghost') as SVGGElement;
const paramsEl = document.getElementById('params') as HTMLDivElement;
const calcEl = document.getElementById('calc') as HTMLDivElement;
const coordEl = document.getElementById('coord') as HTMLSpanElement;
const snapHintEl = document.getElementById('snap-hint') as HTMLSpanElement;
const axisLine = document.getElementById('main-axis') as SVGLineElement;

const SNAP = 0.5; // cm

const elements: OpticalElement[] = [];
const nodes = new Map<string, SVGGElement>();
let selectedId: string | null = null;
let draggingId: string | null = null;
const dragOffset = { x: 0, y: 0 };

/** 放置模式：选中的工具 + 已确定的位置（未确定时为 null） */
let placing: { kind: ElementKind; pos: Vec2 | null } | null = null;

/* ---------- 坐标 ---------- */
function eventToCm(e: PointerEvent): Vec2 {
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
  return { x: (p.x - 400) / SCALE, y: (300 - p.y) / SCALE };
}

function snapToAxis(p: Vec2): { pos: Vec2; snapped: 'axis' | 'origin' | null } {
  let { x, y } = p;
  let snapped: 'axis' | 'origin' | null = null;
  if (Math.abs(y) <= SNAP) { y = 0; snapped = 'axis'; }
  if (Math.abs(x) <= SNAP && Math.abs(y) <= SNAP) { x = 0; snapped = 'origin'; }
  return { pos: { x, y }, snapped };
}

/* ---------- 元件节点 ---------- */
function ensureNode(el: OpticalElement): SVGGElement {
  let node = nodes.get(el.id);
  if (!node) {
    node = createElementNode(el, SCALE);
    nodes.set(el.id, node);
    elementsGroup.appendChild(node);
  }
  return node;
}

function updateNodeTransform(el: OpticalElement): void {
  const node = nodes.get(el.id);
  if (!node) return;
  const p = toPx(el.position);
  const deg = (-el.rotation * 180) / Math.PI;
  node.setAttribute('transform', `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)}) rotate(${deg.toFixed(2)})`);
}

function rebuildNode(el: OpticalElement): void {
  const old = nodes.get(el.id);
  const node = createElementNode(el, SCALE);
  if (old) old.replaceWith(node);
  else elementsGroup.appendChild(node);
  nodes.set(el.id, node);
  updateNodeTransform(el);
  if (selectedId === el.id) node.classList.add('selected');
}

function findEl(id: string | null): OpticalElement | undefined {
  return elements.find((e) => e.id === id);
}

/* ---------- 渲染 ---------- */
function refreshOptics(): void {
  const result = traceScene(elements);
  drawSegments(raysGroup, result.segments);
  const images = computeImages(elements);
  drawImages(imagesGroup, images);
  drawScreenHits(screenGroup, result.screenHits, elements);
  const sel = findEl(selectedId);
  renderCalc(calcEl, sel ?? null, elements, images);
  history.replaceState(null, '', `#config=${encodeScene(elements)}`);
}

function refreshInspector(): void {
  const sel = findEl(selectedId);
  if (!sel) {
    paramsEl.innerHTML = '<p class="hint">选中元件后显示参数</p>';
    return;
  }
  renderInspector(
    paramsEl,
    sel,
    (key, val) => {
      sel.params[key] = val;
      rebuildNode(sel);
      refreshOptics();
    },
    (deg) => {
      sel.rotation = (deg * Math.PI) / 180;
      updateNodeTransform(sel);
      refreshOptics();
    },
    () => removeElement(sel.id),
  );
}

function syncAll(): void {
  for (const el of elements) { ensureNode(el); updateNodeTransform(el); }
  for (const [id, node] of Array.from(nodes)) {
    if (!findEl(id)) { node.remove(); nodes.delete(id); }
  }
  refreshInspector();
  refreshOptics();
}

function select(id: string | null): void {
  selectedId = id;
  nodes.forEach((n, nid) => n.classList.toggle('selected', nid === id));
  refreshInspector();
  refreshOptics();
}

function addElement(kind: ElementKind, pos?: Vec2, rotDeg?: number, params?: Record<string, number>): OpticalElement {
  const el: OpticalElement = {
    id: nextId(),
    kind,
    position: pos ?? { x: 0, y: 0 },
    rotation: ((rotDeg ?? 0) * Math.PI) / 180,
    params: params ?? defaultParams(kind),
  };
  elements.push(el);
  ensureNode(el);
  updateNodeTransform(el);
  select(el.id);
  return el;
}

function removeElement(id: string): void {
  const i = elements.findIndex((e) => e.id === id);
  if (i >= 0) elements.splice(i, 1);
  const node = nodes.get(id);
  if (node) { node.remove(); nodes.delete(id); }
  if (selectedId === id) selectedId = null;
  syncAll();
}

/* ---------- 放置模式 ---------- */
function updateToolboxHighlight(): void {
  document.querySelectorAll('#tool-list li').forEach((li) => {
    li.classList.toggle('active', placing?.kind === (li as HTMLElement).dataset.tool);
  });
}

function setPlacing(kind: ElementKind | null): void {
  placing = kind ? { kind, pos: null } : null;
  clearGroup(ghostGroup);
  updateToolboxHighlight();
  snapHintEl.textContent = kind ? '放置模式：点击画布确定位置（Esc 取消）' : '';
}

function drawGhost(cm: Vec2 | null): void {
  clearGroup(ghostGroup);
  if (!placing) return;
  const pos = placing.pos ?? cm;
  if (!pos) return;
  let rot = 0;
  if (placing.pos && cm && (Math.abs(cm.x - placing.pos.x) > 1e-6 || Math.abs(cm.y - placing.pos.y) > 1e-6)) {
    rot = Math.atan2(cm.y - placing.pos.y, cm.x - placing.pos.x);
  }
  const ghost = createElementNode({
    id: 'ghost', kind: placing.kind, position: pos, rotation: rot, params: defaultParams(placing.kind),
  }, SCALE);
  ghost.setAttribute('class', `${ghost.getAttribute('class')} ghost`);
  const p = toPx(pos);
  const deg = (-rot * 180) / Math.PI;
  ghost.setAttribute('transform', `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)}) rotate(${deg.toFixed(2)})`);
  ghostGroup.appendChild(ghost);

  if (placing.pos && cm) {
    const a = toPx(placing.pos);
    const b = toPx(cm);
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', a.x.toFixed(2));
    line.setAttribute('y1', a.y.toFixed(2));
    line.setAttribute('x2', b.x.toFixed(2));
    line.setAttribute('y2', b.y.toFixed(2));
    line.setAttribute('class', 'ghost-line');
    ghostGroup.appendChild(line);
  }
}

svg.addEventListener('pointerdown', (e) => {
  if (!placing) return;
  e.stopPropagation();
  const cm = eventToCm(e);
  if (!placing.pos) {
    placing.pos = cm;
    drawGhost(cm);
    snapHintEl.textContent = '点击画布确定方向（Esc 取消）';
  } else {
    const rot = Math.atan2(cm.y - placing.pos.y, cm.x - placing.pos.x);
    addElement(placing.kind, { ...placing.pos }, (rot * 180) / Math.PI);
    setPlacing(null);
  }
});

/* ---------- 交互：拖拽 + 吸附 ---------- */
elementsGroup.addEventListener('pointerdown', (e) => {
  if (placing) return; // 放置模式下不选元件
  const target = (e.target as Element).closest('.element') as SVGGElement | null;
  const id = target?.getAttribute('data-id');
  const el = findEl(id);
  if (!el) { select(null); return; }
  draggingId = el.id;
  const cm = eventToCm(e);
  dragOffset.x = el.position.x - cm.x;
  dragOffset.y = el.position.y - cm.y;
  try { target?.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  select(el.id);
});

window.addEventListener('pointermove', (e: PointerEvent) => {
  const cm = eventToCm(e);
  coordEl.textContent = `坐标：(${cm.x.toFixed(1)}, ${cm.y.toFixed(1)}) cm`;
  if (placing) { drawGhost(cm); return; }
  if (!draggingId) return;
  const el = findEl(draggingId);
  if (!el) return;
  const raw = { x: cm.x + dragOffset.x, y: cm.y + dragOffset.y };
  const { pos, snapped } = snapToAxis(raw);
  el.position = pos;
  updateNodeTransform(el);
  axisLine.classList.toggle('active', snapped !== null);
  snapHintEl.textContent = snapped === 'origin' ? '已吸附到原点' : snapped === 'axis' ? '已吸附到主光轴' : '';
  refreshOptics();
});

window.addEventListener('pointerup', () => {
  draggingId = null;
  axisLine.classList.remove('active');
  snapHintEl.textContent = '';
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && placing) { setPlacing(null); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    removeElement(selectedId);
  }
});

/* ---------- 初始化 ---------- */
buildToolbox(document.getElementById('tool-list') as HTMLUListElement, (kind) => {
  setPlacing(placing?.kind === kind ? null : kind);
});

drawGrid(document.getElementById('grid') as SVGGElement);

document.getElementById('clear-all')?.addEventListener('click', () => {
  elements.length = 0;
  nodes.forEach((n) => n.remove());
  nodes.clear();
  selectedId = null;
  setPlacing(null);
  syncAll();
});

function loadInitial(): void {
  const data = decodeScene(location.hash);
  if (data && data.length > 0) {
    for (const d of data) {
      elements.push({
        id: nextId(),
        kind: d.kind,
        position: { x: d.pos[0], y: d.pos[1] },
        rotation: d.rot,
        params: { ...d.params },
      });
    }
    syncAll();
    return;
  }
  addElement('fan-source', { x: -20, y: 0 }, 0, { wavelength: 0, rays: 16, angle: 40 });
  addElement('convex-lens', { x: 0, y: 0 }, 0, { f: 10, D: 6, n: 1.5 });
  addElement('screen', { x: 20, y: 0 }, 0, { W: 10 });
  select(null);
}

loadInitial();
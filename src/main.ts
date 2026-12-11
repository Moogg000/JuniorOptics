/** 几何光学实验室 · 主入口 */
import type { ElementKind, OpticalElement } from './engine/elements.js';
import { defaultParams } from './engine/elements.js';
import { traceScene } from './engine/trace.js';
import { computeImages } from './engine/image.js';
import type { ImageMarker } from './engine/image.js';
import { encodeScene, decodeScene, nextId } from './engine/scene.js';
import { createElementNode } from './render/elementViews.js';
import {
  SCALE, toPx, drawGrid, drawSegments, drawImages, drawScreenHits,
} from './render/sceneRenderer.js';
import type { SceneElementData } from './engine/scene.js';
import { buildToolbox } from './ui/toolbox.js';
import { renderInspector, renderCalc } from './ui/inspector.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const elementsGroup = document.getElementById('elements') as SVGGElement;
const raysGroup = document.getElementById('rays') as SVGGElement;
const imagesGroup = document.getElementById('images') as SVGGElement;
const screenGroup = document.getElementById('screen-hits') as SVGGElement;
const paramsEl = document.getElementById('params') as HTMLDivElement;
const calcEl = document.getElementById('calc') as HTMLDivElement;
const coordEl = document.getElementById('coord') as HTMLSpanElement;
const snapHintEl = document.getElementById('snap-hint') as HTMLSpanElement;
const axisLine = document.getElementById('main-axis') as SVGLineElement;
const svg = document.getElementById('workbench') as SVGSVGElement;

const SNAP = 0.5; // cm

const elements: OpticalElement[] = [];
const nodes = new Map<string, SVGGElement>();
let selectedId: string | null = null;
let draggingId: string | null = null;
const dragOffset = { x: 0, y: 0 };

/* ---------- 坐标 ---------- */
function eventToCm(e: PointerEvent): { x: number; y: number } {
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
  return { x: (p.x - 400) / SCALE, y: (300 - p.y) / SCALE };
}

function snapToAxis(p: { x: number; y: number }): { pos: { x: number; y: number }; snapped: 'axis' | 'origin' | null } {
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

function addElement(kind: ElementKind, pos?: { x: number; y: number }, rotDeg?: number, params?: Record<string, number>): OpticalElement {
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

/* ---------- 交互：拖拽 + 吸附 ---------- */
elementsGroup.addEventListener('pointerdown', (e: PointerEvent) => {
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
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    removeElement(selectedId);
  }
});

/* ---------- 初始化 ---------- */
buildToolbox(document.getElementById('tool-list') as HTMLUListElement, (kind) => {
  addElement(kind, { x: 0, y: 0 });
});

drawGrid(document.getElementById('grid') as SVGGElement);

document.getElementById('clear-all')?.addEventListener('click', () => {
  elements.length = 0;
  nodes.forEach((n) => n.remove());
  nodes.clear();
  selectedId = null;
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
  // 默认演示场景：点光源 → 凸透镜 → 光屏（u=2f，成倒立等大实像）
  addElement('point-source', { x: -20, y: 0 }, 0, { wavelength: 550, rays: 24, angle: 30 });
  addElement('convex-lens', { x: 0, y: 0 }, 0, { f: 10, D: 6, n: 1.5 });
  addElement('screen', { x: 20, y: 0 }, 0, { W: 10 });
  select(null);
}

loadInitial();
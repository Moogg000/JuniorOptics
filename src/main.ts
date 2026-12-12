/** 几何光学实验室 · 主入口 */
import type { ElementKind, OpticalElement } from './engine/elements.js';
import { defaultParams, elementLabel, localToWorld, worldToLocal } from './engine/elements.js';
import type { Vec2 } from './engine/vector.js';
import type { Segment } from './engine/ray.js';
import { traceScene } from './engine/trace.js';
import { computeImages, isLens, objectDistance, imageDistance, axialPoint } from './engine/image.js';
import type { ImageMarker } from './engine/image.js';
import { encodeScene, decodeScene, nextId } from './engine/scene.js';
import { viewBox, zoomAt, panView, BASE_W, BASE_H } from './engine/view.js';
import type { ViewState, ViewBox } from './engine/view.js';
import { createElementNode } from './render/elementViews.js';
import {
  SCALE, toPx, drawGrid, drawSegments, drawImages, drawScreenHits, clearGroup,
} from './render/sceneRenderer.js';
import { buildToolbox } from './ui/toolbox.js';
import { renderInspector, renderCalc } from './ui/inspector.js';
import { renderScreenView } from './ui/screenView.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function must<T extends Element>(id: string): T {
  const n = document.getElementById(id);
  if (!n) throw new Error(`缺少元素 #${id}`);
  return n as unknown as T;
}

const svg = must<SVGSVGElement>('workbench');
const elementsGroup = must<SVGGElement>('elements');
const raysGroup = must<SVGGElement>('rays');
const imagesGroup = must<SVGGElement>('images');
const screenGroup = must<SVGGElement>('screen-hits');
const ghostGroup = must<SVGGElement>('ghost');
const overlayGroup = must<SVGGElement>('overlay');
const paramsEl = must<HTMLDivElement>('params');
const calcEl = must<HTMLDivElement>('calc');
const coordEl = must<HTMLSpanElement>('coord');
const snapHintEl = must<HTMLSpanElement>('snap-hint');
const axisLine = must<SVGLineElement>('main-axis');
const axisArrow = must<SVGPolygonElement>('axis-arrow');
const axisLabel = must<SVGTextElement>('axis-label');
const gridGroup = must<SVGGElement>('grid');
const zoomLabel = must<HTMLButtonElement>('zoom-reset');
const zoomInBtn = must<HTMLButtonElement>('zoom-in');
const zoomOutBtn = must<HTMLButtonElement>('zoom-out');
const screenViewSvg = must<SVGSVGElement>('screen-view-svg');
const screenViewInfo = must<HTMLDivElement>('screen-view-info');
const toggleLensBtn = must<HTMLButtonElement>('toggle-lens');
const inspectorTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.inspector-tab'));
const inspectorPanes = new Map(
  Array.from(document.querySelectorAll<HTMLElement>('.inspector-pane')).map((pane) => [pane.id.replace('tab-', ''), pane]),
);

const SNAP = 1.5; // cm（吸附手感更大）
const FOCUS_SNAP = 0.5; // cm：F 光源教学场景中关键物/像距的吸附范围

/* ---------- 工作台视图（缩放 / 平移） ---------- */
const view: ViewState = { scale: 1, cx: BASE_W / 2, cy: BASE_H / 2 };
let spaceDown = false;
let panning = false;
let panLast: { x: number; y: number } | null = null;
let pinchDist = 0;
const pointers = new Map<number, { x: number; y: number }>();
let gridRaf = 0;

const elements: OpticalElement[] = [];
const nodes = new Map<string, SVGGElement>();
let selectedId: string | null = null;
let draggingId: string | null = null;
let rotatingId: string | null = null;
const dragOffset = { x: 0, y: 0 };
let placing: ElementKind | null = null;

/* ---------- SVG 小工具 ---------- */
function svgEl(tag: string, attrs: Record<string, string>): SVGElement {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}
function circle(x: number, y: number, r: number, cls: string): SVGCircleElement {
  return svgEl('circle', { cx: x.toFixed(2), cy: y.toFixed(2), r: String(r), class: cls }) as SVGCircleElement;
}
function text(x: number, y: number, content: string, cls: string): SVGTextElement {
  const t = svgEl('text', { x: x.toFixed(2), y: y.toFixed(2), class: cls }) as SVGTextElement;
  t.textContent = content;
  return t;
}

/* ---------- 坐标 ---------- */
function eventToCm(e: PointerEvent): Vec2 {
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
  return { x: (p.x - 400) / SCALE, y: (300 - p.y) / SCALE };
}

/** 浏览器坐标 -> SVG 用户坐标（viewBox 坐标） */
function clientToViewBox(clientX: number, clientY: number): Vec2 {
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: view.cx, y: view.cy };
  const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
  return { x: p.x, y: p.y };
}

/** 应用视图：改 viewBox，主光轴延伸到视野两端，并重绘网格 */
function applyView(): void {
  const vb = viewBox(view);
  svg.setAttribute('viewBox', `${vb.x.toFixed(2)} ${vb.y.toFixed(2)} ${vb.w.toFixed(2)} ${vb.h.toFixed(2)}`);
  const ax = vb.x + vb.w;
  axisLine.setAttribute('x1', vb.x.toFixed(2));
  axisLine.setAttribute('x2', ax.toFixed(2));
  axisLine.setAttribute('y1', '300');
  axisLine.setAttribute('y2', '300');
  axisArrow.setAttribute('points', `${ax.toFixed(2)},300 ${(ax - 13).toFixed(2)},294 ${(ax - 13).toFixed(2)},306`);
  axisLabel.setAttribute('x', (ax - 34).toFixed(2));
  axisLabel.setAttribute('y', '290');
  zoomLabel.textContent = `${Math.round(view.scale * 100)}%`;
  scheduleGrid(vb);
}

/** 用 rAF 合并网格重绘，滚轮 / 捏合时保持流畅 */
function scheduleGrid(vb?: ViewBox): void {
  if (gridRaf) return;
  gridRaf = requestAnimationFrame(() => {
    gridRaf = 0;
    const b = vb ?? viewBox(view);
    drawGrid(gridGroup, b.x, b.y, b.x + b.w, b.y + b.h);
  });
}

/** 以视野中心为锚点缩放（按钮用） */
function zoomBy(factor: number): void {
  const vb = viewBox(view);
  Object.assign(view, zoomAt(view, { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 }, factor));
  applyView();
}

function snapToAxis(p: Vec2): { pos: Vec2; snapped: 'axis' | 'origin' | null } {
  let { x, y } = p;
  let snapped: 'axis' | 'origin' | null = null;
  if (Math.abs(y) <= SNAP) { y = 0; snapped = 'axis'; }
  if (Math.abs(x) <= SNAP && Math.abs(y) <= SNAP) { x = 0; snapped = 'origin'; }
  return { pos: { x, y }, snapped };
}

/**
 * F 光源教学辅助：当拖动 F、透镜或光屏时，吸附到可在光屏上成像的教学位置。
 * 注意 u = f 时像在无穷远，因此光屏不吸附到 v = f；等大倒立像为 u = v = 2f。
 * 吸附只沿透镜主轴修正，因此不改变用户已经摆好的高度关系。
 */
function snapFImageDistance(el: OpticalElement, raw: Vec2): { pos: Vec2; hint: string | null } {
  const fSource = elements.find((e) => e.kind === 'f-source');
  const lens = elements.find((e) => isLens(e.kind));
  if (!fSource || !lens || !['f-source', 'screen', 'convex-lens', 'concave-lens', 'plano-convex', 'plano-concave'].includes(el.kind)) {
    return { pos: raw, hint: null };
  }
  const f = Math.abs(lens.params.f ?? 10);
  if (f < 1e-6) return { pos: raw, hint: null };
  const objectTargets = [f, 2 * f];
  const screenTargets = [2 * f];
  const nearest = (value: number, targets: number[]): number | null => {
    const candidate = targets.reduce((best, target) => Math.abs(value - target) < Math.abs(value - best) ? target : best, targets[0]);
    return Math.abs(value - candidate) <= FOCUS_SNAP ? candidate : null;
  };

  if (el.kind === 'f-source') {
    const local = worldToLocal(lens, raw);
    const target = nearest(-local.x, objectTargets);
    return target === null ? { pos: raw, hint: null } : {
      pos: localToWorld(lens, { x: -target, y: local.y }), hint: `F 光源已吸附：物距 u=${target.toFixed(1)} cm`,
    };
  }
  if (el.kind === 'screen') {
    const local = worldToLocal(lens, raw);
    const target = nearest(local.x, screenTargets);
    return target === null ? { pos: raw, hint: null } : {
      pos: localToWorld(lens, { x: target, y: local.y }), hint: `光屏已吸附：像距 v=${target.toFixed(1)} cm`,
    };
  }

  // 移动透镜时，同时检查相对 F 光源的 u 和相对光屏的 v，取需要移动最少的一项。
  const sourceLocal = worldToLocal({ ...lens, position: raw }, fSource.position);
  const candidates: Array<{ delta: number; target: number; label: 'u' | 'v' }> = [];
  const uTarget = nearest(-sourceLocal.x, objectTargets);
  if (uTarget !== null) candidates.push({ delta: sourceLocal.x + uTarget, target: uTarget, label: 'u' });
  const screen = elements.find((e) => e.kind === 'screen');
  if (screen) {
    const screenLocal = worldToLocal({ ...lens, position: raw }, screen.position);
    const vTarget = nearest(screenLocal.x, screenTargets);
    if (vTarget !== null) candidates.push({ delta: screenLocal.x - vTarget, target: vTarget, label: 'v' });
  }
  if (!candidates.length) return { pos: raw, hint: null };
  const best = candidates.reduce((a, b) => Math.abs(a.delta) <= Math.abs(b.delta) ? a : b);
  return {
    pos: localToWorld({ ...lens, position: raw }, { x: best.delta, y: 0 }),
    hint: `透镜已吸附：${best.label === 'u' ? '物距 u' : '像距 v'}=${best.target.toFixed(1)} cm`,
  };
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
function findEl(id: string | null | undefined): OpticalElement | undefined {
  return elements.find((e) => e.id === id);
}

/* ---------- overlay：焦点 / 物距像距 / 名称 / 旋转手柄 ---------- */
function drawDistLine(a: Vec2, b: Vec2, label: string, cls: string): void {
  const pa = toPx(a);
  const pb = toPx(b);
  overlayGroup.appendChild(svgEl('line', {
    x1: pa.x.toFixed(2), y1: pa.y.toFixed(2), x2: pb.x.toFixed(2), y2: pb.y.toFixed(2),
    class: `dist-line ${cls}`,
  }));
  overlayGroup.appendChild(text((pa.x + pb.x) / 2, (pa.y + pb.y) / 2 - 4, label, `dist-label ${cls}`));
}

function drawOverlay(images: ImageMarker[], segments: Segment[]): void {
  clearGroup(overlayGroup);
  if (elements.length === 0) {
    overlayGroup.appendChild(text(400, 300, '点击左侧工具库添加元件', 'empty-hint'));
    return;
  }
  const sel = findEl(selectedId);
  if (!sel) return;
  const p = toPx(sel.position);

  // 名称
  overlayGroup.appendChild(text(p.x + 6, p.y - 10, elementLabel(sel.kind), 'el-name'));

  // 虚像：画反向延长虚线。优先从光线离开元件的位置（透镜面 / 镜面）
  // 连到像点，符合"折射（反射）光线反向延长过像点"的几何关系。
  const imgMark = images.find((m) => m.elementId === sel.id);
  if (imgMark && imgMark.type === 'virtual') {
    const ip = toPx(imgMark.point);
    // 收集元件出射面上的不同出射点：同一几何光线会按波长分裂出多条副本，
    // 必须按出射点去重，否则会画出两条重合的反向延长线
    const pts: Array<{ s: Segment; lp: Vec2 }> = [];
    const seen = new Set<string>();
    for (const s of segments) {
      const lp = worldToLocal(sel, s.a);
      // 光线起点落在元件出射面上（局部 x≈0）且不是沿主光轴的光
      if (Math.abs(lp.x) > 0.3 || Math.abs(lp.y) < 0.3) continue;
      const key = `${s.a.x.toFixed(1)},${s.a.y.toFixed(1)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pts.push({ s, lp });
    }
    // 取离主光轴最远的一上一下两条，虚线张角最大、最清晰
    pts.sort((a, b) => a.lp.y - b.lp.y);
    const picked = pts.length <= 2 ? pts : [pts[0], pts[pts.length - 1]];
    for (const { s } of picked) {
      const pa = toPx(s.a);
      overlayGroup.appendChild(svgEl('line', {
        x1: pa.x.toFixed(2), y1: pa.y.toFixed(2), x2: ip.x.toFixed(2), y2: ip.y.toFixed(2),
        class: 'virtual-line',
      }));
    }
    if (picked.length === 0) {
      // 兜底：球面镜等无出射面数据时，从元件中心连到像点
      const a = toPx(sel.position);
      overlayGroup.appendChild(svgEl('line', {
        x1: a.x.toFixed(2), y1: a.y.toFixed(2), x2: ip.x.toFixed(2), y2: ip.y.toFixed(2),
        class: 'virtual-line',
      }));
    }
  }

  // 焦距
  let f: number | null = null;
  if (isLens(sel.kind)) f = sel.params.f ?? 10;
  else if (sel.kind === 'concave-mirror' || sel.kind === 'convex-mirror') f = (sel.params.R ?? 20) / 2;

  if (f !== null && Math.abs(f) > 1e-6) {
    const marks: Array<[number, string]> = [[f, 'F'], [2 * f, '2F']];
    if (isLens(sel.kind)) marks.push([-f, 'F'], [-2 * f, '2F']);
    for (const [d, label] of marks) {
      const wp = localToWorld(sel, { x: d, y: 0 });
      const q = toPx(wp);
      overlayGroup.appendChild(circle(q.x, q.y, 3, 'focus-point'));
      overlayGroup.appendChild(text(q.x + 4, q.y - 4, label, 'focus-label'));
    }
    // 物距 u / 像距 v
    const src = elements.find((e) => e.kind === 'point-source' || e.kind === 'fan-source' || e.kind === 'f-source');
    if (src) {
      const u = objectDistance(sel, src.position);
      if (u > 1e-6) {
        const v = imageDistance(f, u);
        drawDistLine(src.position, sel.position, `u=${u.toFixed(1)}`, 'u');
        if (v !== null && Number.isFinite(v)) {
          drawDistLine(sel.position, axialPoint(sel, v), `v=${v.toFixed(1)}`, 'v');
        }
      }
    }
  }

  // 旋转手柄
  const handleR = Math.max(3, ((sel.params.D ?? sel.params.w ?? sel.params.W ?? 6) / 2) + 1.5);
  const hp = toPx(localToWorld(sel, { x: 0, y: -handleR }));
  overlayGroup.appendChild(circle(hp.x, hp.y, 9, 'rotate-ring'));
  const handle = circle(hp.x, hp.y, 6, 'rotate-handle');
  handle.setAttribute('data-id', sel.id);
  overlayGroup.appendChild(handle);
}

/* ---------- 渲染 ---------- */
let opticsRaf = 0;

/** 参数变化时用 rAF 合并重算，拖拽 / 滑块下保持流畅 */
function refreshOptics(): void {
  if (opticsRaf) return;
  opticsRaf = requestAnimationFrame(() => {
    opticsRaf = 0;
    renderOptics();
  });
}

function renderOptics(): void {
  const result = traceScene(elements);
  drawSegments(raysGroup, result.segments);
  const images = computeImages(elements);
  drawImages(imagesGroup, images);
  drawScreenHits(screenGroup, result.screenHits, elements);
  const sel = findEl(selectedId);
  renderCalc(calcEl, sel ?? null, elements, images, result.screenHits);
  drawOverlay(images, result.segments);
  renderScreenView(screenViewSvg, screenViewInfo, toggleLensBtn, elements);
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
    (key, val) => { sel.params[key] = val; rebuildNode(sel); refreshOptics(); },
    (deg) => { sel.rotation = (deg * Math.PI) / 180; updateNodeTransform(sel); refreshOptics(); },
    () => removeElement(sel.id),
  );
}

function selectInspectorTab(name: string): void {
  inspectorTabs.forEach((tab) => {
    const active = tab.dataset.tab === name;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  inspectorPanes.forEach((pane, key) => {
    const active = key === name;
    pane.classList.toggle('active', active);
    pane.hidden = !active;
  });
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
    id: nextId(), kind,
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

/** 切换场景中第一个透镜的凸/凹类型 */
function toggleLensType(): void {
  const lens = elements.find((e) => isLens(e.kind));
  if (!lens) return;
  const absF = Math.abs(lens.params.f ?? 10);
  if ((lens.params.f ?? 10) > 0) {
    lens.kind = 'concave-lens';
    lens.params.f = -absF;
  } else {
    lens.kind = 'convex-lens';
    lens.params.f = absF;
  }
  rebuildNode(lens);
  refreshOptics();
}

/* ---------- 放置模式 ---------- */
function updateToolboxHighlight(): void {
  document.querySelectorAll('#tool-list li').forEach((li) => {
    li.classList.toggle('active', placing === (li as HTMLElement).dataset.tool);
  });
}
function setPlacing(kind: ElementKind | null): void {
  placing = kind;
  clearGroup(ghostGroup);
  updateToolboxHighlight();
  snapHintEl.textContent = kind ? '放置模式：点击画布放置（Esc 取消）' : '';
}
function drawGhost(cm: Vec2 | null): void {
  clearGroup(ghostGroup);
  if (!placing || !cm) return;
  const { pos } = snapToAxis(cm);
  const ghost = createElementNode({
    id: 'ghost', kind: placing, position: pos, rotation: 0, params: defaultParams(placing),
  }, SCALE);
  ghost.setAttribute('class', `${ghost.getAttribute('class')} ghost`);
  const p = toPx(pos);
  ghost.setAttribute('transform', `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)})`);
  ghostGroup.appendChild(ghost);
}
svg.addEventListener('pointerdown', (e) => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  // 双指捏合缩放：取消单指拖拽 / 旋转
  if (pointers.size === 2) {
    draggingId = null;
    rotatingId = null;
    panning = false;
    svg.classList.remove('panning');
    const [a, b] = [...pointers.values()];
    pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    for (const id of pointers.keys()) { try { svg.setPointerCapture(id); } catch { /* ignore */ } }
    return;
  }
  if (placing) {
    e.stopPropagation();
    const cm = eventToCm(e);
    const { pos, snapped } = snapToAxis(cm);
    addElement(placing, pos, 0);
    setPlacing(null);
    snapHintEl.textContent = snapped === 'origin' ? '已吸附到原点' : snapped === 'axis' ? '已吸附到主光轴' : '';
    window.setTimeout(() => { if (!placing) snapHintEl.textContent = ''; }, 1200);
    return;
  }
  if (spaceDown || e.button === 1) {
    e.preventDefault();
    panning = true;
    panLast = { x: e.clientX, y: e.clientY };
    draggingId = null;
    rotatingId = null;
    svg.classList.add('panning');
    try { svg.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }
});

svg.addEventListener('wheel', (e: WheelEvent) => {
  e.preventDefault();
  const factor = Math.exp(-e.deltaY * 0.0015);
  Object.assign(view, zoomAt(view, clientToViewBox(e.clientX, e.clientY), factor));
  applyView();
}, { passive: false });

elementsGroup.addEventListener('dblclick', (e) => {
  const target = (e.target as Element).closest('.element') as SVGGElement | null;
  const id = target?.getAttribute('data-id');
  const el = findEl(id);
  if (el) removeElement(el.id);
});

/* ---------- 旋转手柄拖拽 ---------- */
overlayGroup.addEventListener('pointerdown', (e) => {
  if (spaceDown || e.button === 1) return;
  const target = (e.target as Element).closest('.rotate-handle') as SVGCircleElement | null;
  const id = target?.getAttribute('data-id');
  const el = findEl(id);
  if (!el) return;
  rotatingId = el.id;
  e.stopPropagation();
  try { target?.setPointerCapture(e.pointerId); } catch { /* ignore */ }
});

/* ---------- 拖拽 + 吸附 ---------- */
elementsGroup.addEventListener('pointerdown', (e) => {
  if (placing || spaceDown || e.button === 1) return;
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
  if (panning && panLast) {
    const rect = svg.getBoundingClientRect();
    const vb = viewBox(view);
    const dx = (e.clientX - panLast.x) * (vb.w / rect.width);
    const dy = (e.clientY - panLast.y) * (vb.h / rect.height);
    panLast = { x: e.clientX, y: e.clientY };
    Object.assign(view, panView(view, dx, dy));
    applyView();
    return;
  }
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    if (dist > 0 && pinchDist > 0) {
      const anchor = clientToViewBox((a.x + b.x) / 2, (a.y + b.y) / 2);
      Object.assign(view, zoomAt(view, anchor, dist / pinchDist));
      pinchDist = dist;
      applyView();
    }
    return;
  }
  if (rotatingId) {
    const el = findEl(rotatingId);
    if (!el) return;
    let ang = Math.atan2(cm.y - el.position.y, cm.x - el.position.x) + Math.PI / 2;
    if (!e.shiftKey) { const step = Math.PI / 12; ang = Math.round(ang / step) * step; }
    el.rotation = ang;
    updateNodeTransform(el);
    refreshOptics();
    return;
  }
  if (!draggingId) return;
  const el = findEl(draggingId);
  if (!el) return;
  const raw = { x: cm.x + dragOffset.x, y: cm.y + dragOffset.y };
  const fSnap = snapFImageDistance(el, raw);
  const { pos, snapped } = snapToAxis(fSnap.pos);
  el.position = pos;
  updateNodeTransform(el);
  axisLine.classList.toggle('active', snapped !== null);
  snapHintEl.textContent = fSnap.hint ?? (snapped === 'origin' ? '已吸附到原点' : snapped === 'axis' ? '已吸附到主光轴' : '');
  refreshOptics();
});

function endPointer(e: PointerEvent): void {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinchDist = 0;
  if (pointers.size === 0) {
    panning = false;
    panLast = null;
    svg.classList.remove('panning');
  }
  draggingId = null;
  rotatingId = null;
  axisLine.classList.remove('active');
  if (!placing) snapHintEl.textContent = '';
}
window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
    if (!spaceDown) { spaceDown = true; svg.classList.add('space'); }
    e.preventDefault();
    return;
  }
  if (e.key === 'Escape' && placing) { setPlacing(null); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    removeElement(selectedId);
  }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') { spaceDown = false; svg.classList.remove('space'); }
});

/* ---------- 初始化 ---------- */
buildToolbox(must<HTMLDivElement>('tool-list'), (kind) => {
  setPlacing(placing === kind ? null : kind);
});
inspectorTabs.forEach((tab) => tab.addEventListener('click', () => selectInspectorTab(tab.dataset.tab ?? 'params')));
drawGrid(gridGroup);
zoomInBtn.addEventListener('click', () => zoomBy(1.25));
zoomOutBtn.addEventListener('click', () => zoomBy(0.8));
zoomLabel.addEventListener('click', () => {
  Object.assign(view, { scale: 1, cx: BASE_W / 2, cy: BASE_H / 2 });
  applyView();
});
toggleLensBtn.addEventListener('click', toggleLensType);
document.getElementById('copy-link')?.addEventListener('click', async () => {
  const url = location.href;
  try {
    await navigator.clipboard.writeText(url);
    snapHintEl.textContent = '已复制场景链接';
  } catch {
    snapHintEl.textContent = url;
  }
  window.setTimeout(() => { if (!placing) snapHintEl.textContent = ''; }, 1600);
});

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
        id: nextId(), kind: d.kind,
        position: { x: d.pos[0], y: d.pos[1] },
        rotation: d.rot, params: { ...defaultParams(d.kind), ...d.params },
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
applyView();

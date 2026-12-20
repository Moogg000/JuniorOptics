/** 几何光学实验室 · 主入口 */
import type { ElementKind, OpticalElement } from './engine/elements.js';
import {
  defaultParams, elementLabel, localToWorld, worldToLocal, maxLensAperture,
  MAX_PARAXIAL_ANGLE_DEG, SOURCE_DEFS, F_APERTURE_SAMPLES, intersect,
} from './engine/elements.js';
import type { Vec2 } from './engine/vector.js';
import { add, normalize, scale, sub } from './engine/vector.js';
import type { Segment } from './engine/ray.js';
import { traceScene } from './engine/trace.js';
import {
  computeImages, isLens, objectDistance, imageDistance, axialPoint, lensImageDescription,
  measureFScreen, screenCapturesImage,
} from './engine/image.js';
import type { FScreenReading, ImageMarker } from './engine/image.js';
import {
  encodeScene, decodeScenePayload, nextId, escapeCsvCell,
  MAX_OBSERVATION_LENGTH, MAX_SCENE_RECORDS, MAX_SCENE_ELEMENTS, sanitizeObservation,
  constrainScenePosition,
} from './engine/scene.js';
import type { ExperimentRecord } from './engine/scene.js';
import { PRESETS } from './engine/presets.js';
import { viewBox, zoomAt, panView, BASE_W, BASE_H } from './engine/view.js';
import type { ViewState, ViewBox } from './engine/view.js';
import { createElementNode } from './render/elementViews.js';
import {
  SCALE, toPx, drawGrid, drawSegments, drawImages, drawScreenHits, drawFImage, clearGroup,
} from './render/sceneRenderer.js';
import { buildToolbox } from './ui/toolbox.js';
import { renderInspector, renderCalc } from './ui/inspector.js';
import { renderScreenView } from './ui/screenView.js';
import { HistoryStack } from './ui/history.js';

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
const benchRulerGroup = must<SVGGElement>('bench-ruler');
const zoomLabel = must<HTMLButtonElement>('zoom-reset');
const zoomInBtn = must<HTMLButtonElement>('zoom-in');
const zoomOutBtn = must<HTMLButtonElement>('zoom-out');
const screenViewSvg = must<SVGSVGElement>('screen-view-svg');
const screenViewInfo = must<HTMLDivElement>('screen-view-info');
const toggleLensBtn = must<HTMLButtonElement>('toggle-lens');
const principalGroup = svgEl('g', { id: 'principal-ray-layer' }) as SVGGElement;
raysGroup.after(principalGroup);
const recordsEl = must<HTMLDivElement>('records');
const printReportEl = must<HTMLElement>('print-report-content');
const benchModeBtn = must<HTMLButtonElement>('bench-mode');
benchModeBtn.setAttribute('aria-pressed', 'false');
const taskCardEl = must<HTMLElement>('task-card');
const inspectorTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.inspector-tab'));
const inspectorPanes = new Map(
  Array.from(document.querySelectorAll<HTMLElement>('.inspector-pane')).map((pane) => [pane.id.replace('tab-', ''), pane]),
);

const SNAP = 0.5; // cm：主光轴吸附范围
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
let records: ExperimentRecord[] = [];
let activePreset = 'lens';
let benchMode = false;
type Snapshot = { scene: string; selectedId: string | null; preset: string };
const historyStack = new HistoryStack<Snapshot>();
let restoring = false;
const nodes = new Map<string, SVGGElement>();
let selectedId: string | null = null;
let draggingId: string | null = null;
let rotatingId: string | null = null;
const dragOffset = { x: 0, y: 0 };
let placing: ElementKind | null = null;
let gestureBefore: Snapshot | null = null;
let gestureChanged = false;
let parameterHistoryKey: string | null = null;
let rotationHistoryActive = false;
let recordCounter = 0;

function nextRecordId(): string {
  recordCounter += 1;
  let id = `r-${Date.now().toString(36)}-${recordCounter}`;
  while (records.some((record) => record.id === id)) id = `r-${Date.now().toString(36)}-${++recordCounter}`;
  return id;
}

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
  drawBenchRuler(vb);
}

function drawBenchRuler(vb = viewBox(view)): void {
  clearGroup(benchRulerGroup);
  if (!benchMode) return;
  const first = Math.ceil((vb.x - BASE_W / 2) / SCALE);
  const last = Math.floor((vb.x + vb.w - BASE_W / 2) / SCALE);
  const railY = 326;
  benchRulerGroup.appendChild(svgEl('line', {
    x1: vb.x.toFixed(2), y1: String(railY), x2: (vb.x + vb.w).toFixed(2), y2: String(railY), class: 'bench-rail',
  }));
  for (let cm = first; cm <= last; cm++) {
    const x = BASE_W / 2 + cm * SCALE;
    const major = cm % 5 === 0;
    benchRulerGroup.appendChild(svgEl('line', {
      x1: x.toFixed(2), y1: String(railY), x2: x.toFixed(2), y2: String(railY + (major ? 10 : 6)),
      class: major ? 'bench-tick major' : 'bench-tick',
    }));
    if (major) {
      const label = text(x, railY + 24, `${cm}`, 'bench-label');
      label.setAttribute('text-anchor', 'middle');
      benchRulerGroup.appendChild(label);
    }
  }
  benchRulerGroup.appendChild(text(vb.x + 8, railY + 24, 'cm', 'bench-unit'));
}

function setBenchMode(enabled: boolean): void {
  benchMode = enabled;
  document.body.classList.toggle('bench-mode', enabled);
  benchModeBtn.setAttribute('aria-pressed', String(enabled));
  benchModeBtn.title = enabled ? '退出光具座模式' : '切换光具座模式';
  snapHintEl.textContent = enabled ? '光具座模式：元件沿主光轴放置' : '已退出光具座模式';
  applyView();
  window.setTimeout(() => { if (!placing) snapHintEl.textContent = ''; }, 1400);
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

function snapToAxis(p: Vec2): { pos: Vec2; snapped: 'axis' | null } {
  let { x, y } = p;
  let snapped: 'axis' | null = null;
  if (Math.abs(y) <= SNAP) { y = 0; snapped = 'axis'; }
  return { pos: { x, y }, snapped };
}

/** 课堂对齐辅助：接近元件中心、焦点或 2F 时显示并吸附。 */
function snapToOpticalGuide(el: OpticalElement, raw: Vec2): { pos: Vec2; hint: string | null; lockHeight?: boolean } {
  if (el.kind === 'screen' || el.kind === 'f-source' || isLens(el.kind)) return { pos: raw, hint: null };
  const lens = elements.find((candidate) => isLens(candidate.kind));
  if (!lens) return { pos: raw, hint: null };
  const local = worldToLocal(lens, raw); const f = Math.abs(lens.params.f ?? 10);
  const targets = [-2 * f, -f, 0, f, 2 * f];
  const nearest = targets.reduce((best, x) => Math.abs(local.x - x) < Math.abs(local.x - best) ? x : best, targets[0]);
  if (Math.abs(local.x - nearest) > 0.45) return { pos: raw, hint: null };
  if (el.kind === 'blocker' && nearest === 0 && Math.abs(Math.sin(el.rotation - lens.rotation)) < 1e-6) {
    const halfLength = (el.params.L ?? 4) / 2;
    const edgeOffset = Math.abs(local.y) - halfLength;
    if (Math.abs(edgeOffset) <= Math.min(SNAP, halfLength / 2)) {
      const y = Math.sign(local.y) * halfLength;
      return { pos: localToWorld(lens, { x: 0, y }), hint: '遮光板边缘已对齐光心', lockHeight: true };
    }
  }
  const label = nearest === 0 ? '透镜光心' : `${nearest < 0 ? '物方' : '像方'} ${Math.abs(nearest) === f ? 'F' : '2F'}`;
  return { pos: localToWorld(lens, { x: nearest, y: local.y }), hint: `辅助对齐：${label}` };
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
  const reading = measureFScreen(elements, result.screenHitsBySource);
  const firstLens = elements.find((el) => isLens(el.kind));
  const blocked = reading?.brightness === 0 && elements.some((el) => el.kind === 'blocker');
  drawImages(imagesGroup, blocked
    ? images.filter((image) => image.elementId !== firstLens?.id) : images);
  drawScreenHits(screenGroup, result.screenHits, elements);
  drawPrincipalRays();
  if (reading?.outline) drawFImage(screenGroup, reading.outline, reading.brightness);
  const sel = findEl(selectedId);
  renderCalc(calcEl, sel ?? null, elements, images, result.screenHits);
  drawOverlay(images, result.segments);
  renderScreenView(screenViewSvg, screenViewInfo, toggleLensBtn, elements, reading);
  updateShareUrl();
  renderTaskCard(reading);
  renderRecords();
}

function updateShareUrl(): void {
  history.replaceState(null, '', `#config=${encodeScene(elements, records, activePreset)}`);
}

function drawPrincipalRays(): void {
  clearGroup(principalGroup);
  const enabled = (document.getElementById('principal-rays') as HTMLInputElement | null)?.checked;
  const lens = elements.find((e) => isLens(e.kind));
  const source = elements.find((e) => e.kind === 'f-source' || e.kind === 'point-source' || e.kind === 'fan-source');
  if (!enabled || !lens || !source) return;
  const fSigned = lens.params.f ?? 10;
  const f = Math.abs(fSigned);
  if (f < 1e-6) return;
  const originLocal = worldToLocal(lens, source.position);
  const u = -originLocal.x;
  if (u <= 1e-6) return;
  const v = imageDistance(fSigned, u);
  const center = lens.position;
  const imageLocal = v !== null && Number.isFinite(v)
    ? { x: v, y: originLocal.y * (-v / u) }
    : null;
  const image = imageLocal ? localToWorld(lens, imageLocal) : null;
  const origin = source.position;
  const boards = elements.filter((el) => el.kind === 'blocker');
  const lineWorld = (a: Vec2, b: Vec2): boolean => {
    const dir = normalize(sub(b, a));
    const ray = { origin: a, dir, rayId: 'principal', wavelength: 550, depth: 0, intensity: 1 };
    let end = b;
    for (const board of boards) {
      const hit = intersect(board, ray);
      if (hit && hit.distance <= Math.hypot(end.x - a.x, end.y - a.y) + 1e-8) end = hit.point;
    }
    principalGroup.appendChild(svgEl('line', {
      x1: toPx(a).x.toFixed(2),
      y1: toPx(a).y.toFixed(2),
      x2: toPx(end).x.toFixed(2),
      y2: toPx(end).y.toFixed(2),
      class: 'principal-ray',
    }));
    return end === b;
  };
  const extensionWorld = (a: Vec2, b: Vec2) => principalGroup.appendChild(svgEl('line', {
    x1: toPx(a).x.toFixed(2),
    y1: toPx(a).y.toFixed(2),
    x2: toPx(b).x.toFixed(2),
    y2: toPx(b).y.toFixed(2),
    class: 'principal-ray principal-extension',
  }));
  const atAxisFar = (direction: 1 | -1, y: number): Vec2 =>
    localToWorld(lens, { x: direction * 60, y });

  const virtualImage = v !== null && v < -1e-9;
  const infinityCase = v === null;

  if (infinityCase) {
    const hitHeights = [originLocal.y, originLocal.y * 0.5, originLocal.y * -0.5];
    for (const height of hitHeights) {
      const hit = localToWorld(lens, { x: 0, y: height });
      if (lineWorld(origin, hit)) lineWorld(hit, atAxisFar(1, height));
    }
    return;
  }

  if (virtualImage && image) {
    const rayHits = [
      localToWorld(lens, { x: 0, y: originLocal.y }),
      center,
      localToWorld(lens, { x: 0, y: originLocal.y * 0.5 }),
    ];
    for (const hit of rayHits) {
      const hitLocal = worldToLocal(lens, hit);
      if (!lineWorld(origin, hit)) continue;
      const away = normalize(sub(hitLocal, worldToLocal(lens, image)));
      const farLocal = add(hitLocal, scale(away, 60));
      const far = localToWorld(lens, farLocal);
      lineWorld(hit, far);
      extensionWorld(hit, image);
    }
    return;
  }

  // 实像：第一条平行主轴，第二条过光心，第三条过物方焦点后平行。
  const hitParallel = localToWorld(lens, { x: 0, y: originLocal.y });
  if (lineWorld(origin, hitParallel) && image) lineWorld(hitParallel, image);

  if (lineWorld(origin, center) && image) lineWorld(center, image);

  if (fSigned > 0) {
    const focusLocal = { x: -f, y: 0 };
    const localDir = normalize(sub(focusLocal, originLocal));
    if (Math.abs(localDir.x) > 1e-6) {
      const t = -originLocal.x / localDir.x;
      const hitLocal = add(originLocal, scale(localDir, t));
      const hit = localToWorld(lens, hitLocal);
      if (lineWorld(origin, hit)) lineWorld(hit, atAxisFar(1, hitLocal.y));
    }
  } else {
    const hit = localToWorld(lens, { x: 0, y: originLocal.y });
    if (lineWorld(origin, hit)) lineWorld(hit, atAxisFar(1, originLocal.y));
  }
}

function saveHistory(): void {
  if (restoring) return;
  const now = { scene: encodeScene(elements, records, activePreset), selectedId, preset: activePreset };
  historyStack.push(now);
}
function beginGesture(): void {
  if (!gestureBefore) gestureBefore = currentSnapshot();
  gestureChanged = false;
}
function markGestureChanged(): void {
  if (gestureBefore) gestureChanged = true;
}
function finishGesture(): void {
  if (gestureBefore && gestureChanged) historyStack.push(gestureBefore);
  gestureBefore = null;
  gestureChanged = false;
}
function beginParameterHistory(key: string): void {
  if (parameterHistoryKey === key) return;
  if (parameterHistoryKey !== null) endParameterHistory();
  parameterHistoryKey = key;
  saveHistory();
}
function endParameterHistory(): void {
  parameterHistoryKey = null;
}
function beginRotationHistory(): void {
  if (rotationHistoryActive) return;
  rotationHistoryActive = true;
  saveHistory();
}
function endRotationHistory(): void {
  rotationHistoryActive = false;
}
function replaceWithPayload(code: string, preset = activePreset, selection: string | null = null): void {
  const data = decodeScenePayload(`#config=${code}`); if (!data) return;
  restoring = true; elements.length = 0; nodes.forEach((n) => n.remove()); nodes.clear();
  for (const d of data.elements) elements.push({
    id: d.id ?? nextId(),
    kind: d.kind,
    position: { x: d.pos[0], y: d.pos[1] },
    rotation: d.rot,
    params: { ...defaultParams(d.kind), ...d.params },
  });
  records = data.records ?? [];
  activePreset = preset;
  selectedId = selection && elements.some((el) => el.id === selection) ? selection : null;
  restoring = false;
  syncAll();
}
function currentSnapshot(): Snapshot {
  return { scene: encodeScene(elements, records, activePreset), selectedId, preset: activePreset };
}
function undo(): void {
  finishGesture();
  endParameterHistory();
  endRotationHistory();
  const prev = historyStack.undo(currentSnapshot());
  if (prev) replaceWithPayload(prev.value.scene, prev.value.preset, prev.value.selectedId);
}
function redo(): void {
  finishGesture();
  endParameterHistory();
  endRotationHistory();
  const next = historyStack.redo(currentSnapshot());
  if (next) replaceWithPayload(next.value.scene, next.value.preset, next.value.selectedId);
}
let prediction = '';

function positionBlocker(board: OpticalElement, lens: OpticalElement, side: string): void {
  saveHistory();
  const diameter = lens.params.D ?? 4;
  const positions: Record<string, number> = { away: diameter + 1, upper: diameter / 2, lower: -diameter / 2, full: 0 };
  board.params.L = diameter;
  board.position = constrainScenePosition(localToWorld(lens, { x: 0, y: positions[side] }));
  board.rotation = lens.rotation;
  rebuildNode(board);
  select(board.id);
  selectInspectorTab('image');
  updateShareUrl();
}

function renderBlockerTask(lens: OpticalElement, board: OpticalElement, reading: FScreenReading | null): void {
  const choices = ['只剩上半部', '只剩下半部', '完整但变暗', '完全消失'];
  const ask = reading?.outline && reading.brightness === 1;
  const half = reading?.outline && reading.pointCounts.every((n) => n === F_APERTURE_SAMPLES / 2);
  const result = half ? '每个物点仍有一半光线通过透镜，像完整但变暗。' : '拖动遮光板，比较像的完整性和亮度。';
  taskCardEl.innerHTML = `<strong>半遮挡实验</strong>` +
    (ask ? `<div>遮住透镜上半片，像会怎样？选择预测后观察。</div>
      <div class="blocker-actions">${choices.map((choice, i) => `<button data-predict="${i}">${choice}</button>`).join('')}</div>`
      : `<div>${half && prediction ? `你的预测是「${prediction}」。` : ''}${result}</div>`) +
    `<div class="blocker-actions">
      <button data-cover="upper">遮住上半片</button><button data-cover="lower">遮住下半片</button>
      <button data-cover="full">全部遮住</button><button data-cover="away">移开遮光板</button>
    </div>`;
  taskCardEl.querySelectorAll('button').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.predict !== undefined) prediction = choices[Number(button.dataset.predict)];
      else prediction = '';
      positionBlocker(board, lens, button.dataset.cover ?? 'upper');
    });
  });
}

const LENS_LAWS = [
  { label: 'u > 2f', u: 24, result: '倒立、缩小的实像' },
  { label: 'u = 2f', u: 16, result: '倒立、等大的实像' },
  { label: 'f < u < 2f', u: 12, result: '倒立、放大的实像' },
  { label: 'u = f', u: 8, result: '不成像，出射光平行' },
  { label: 'u < f', u: 4, result: '正立、放大的虚像' },
] as const;

function currentLensLaw(lens: OpticalElement, source: OpticalElement): number {
  const f = Math.abs(lens.params.f ?? 8);
  const u = objectDistance(lens, source.position);
  const distances = LENS_LAWS.map((law) => Math.abs(u - law.u * f / 8));
  return distances.indexOf(Math.min(...distances));
}

function selectLensLaw(index: number): void {
  const lens = elements.find((el) => isLens(el.kind));
  const source = elements.find((el) => el.kind === 'f-source');
  const screen = elements.find((el) => el.kind === 'screen');
  if (!lens || !source || !screen) return;
  const f = Math.abs(lens.params.f ?? 8);
  const law = LENS_LAWS[index];
  const u = law.u * f / 8;
  source.position = constrainScenePosition(localToWorld(lens, { x: -u, y: 0 }));
  const v = imageDistance(lens.params.f ?? 8, u);
  const screenDistance = v !== null && v > 0 ? v : 2 * f;
  screen.position = constrainScenePosition(localToWorld(lens, { x: screenDistance, y: 0 }));
  updateNodeTransform(source);
  updateNodeTransform(screen);
  select(source.id);
  updateShareUrl();
  refreshOptics();
}

function renderLensLawsTask(lens: OpticalElement, source: OpticalElement): void {
  const active = currentLensLaw(lens, source);
  taskCardEl.innerHTML = `<strong>五种成像规律</strong><div>依次改变物距，观察右侧成像性质和光屏能否承接。</div>
    <div class="law-actions">${LENS_LAWS.map((law, index) => `<button type="button" data-law="${index}" class="${index === active ? 'active' : ''}">${law.label}</button>`).join('')}</div>
    <table class="law-table"><thead><tr><th>物距</th><th>成像结论</th></tr></thead><tbody>${LENS_LAWS.map((law, index) => `<tr class="${index === active ? 'active' : ''}"><td>${law.label}</td><td>${law.result}</td></tr>`).join('')}</tbody></table>`;
  taskCardEl.querySelectorAll<HTMLButtonElement>('[data-law]').forEach((button) => {
    button.addEventListener('click', () => {
      saveHistory();
      selectLensLaw(Number(button.dataset.law));
    });
  });
}

function renderTaskCard(reading: FScreenReading | null): void {
  const preset = PRESETS.find((p) => p.id === activePreset) ?? PRESETS[4];
  const lens = elements.find((e) => isLens(e.kind));
  const src = elements.find((e) => e.kind === 'f-source');
  const board = elements.find((e) => e.kind === 'blocker');
  if (preset.id === 'half-lens' && lens && board && src) {
    renderBlockerTask(lens, board, reading);
    return;
  }
  const fSource = elements.find((e) => e.kind === 'f-source');
  if (preset.id === 'lens-laws' && lens && fSource) {
    renderLensLawsTask(lens, fSource);
    return;
  }
  const f = lens?.params.f ?? 0;
  const atTwoF = !!lens && !!src && f > 0 &&
    Math.abs(objectDistance(lens, src.position) - 2 * f) < 0.6;
  const done = preset.id === 'lens' && atTwoF && reading?.outline;
  taskCardEl.innerHTML = `<strong>${preset.title}</strong><div>${preset.goal}</div><div class="hint">提示：${preset.hint}</div>${done ? '<div class="task-done">✓ 已完成：u = v = 2f，得到倒立等大的清晰实像。</div><button id="task-restart">重新开始</button>' : ''}`;
  taskCardEl.querySelector('#task-restart')?.addEventListener('click', () => loadPreset(preset.id));
}
function renderRecords(): void {
  recordsEl.replaceChildren();
  const actions = document.createElement('div');
  actions.className = 'records-actions';
  const addButton = document.createElement('button');
  addButton.id = 'add-record';
  addButton.type = 'button';
  addButton.textContent = '记录当前';
  const exportButton = document.createElement('button');
  exportButton.id = 'export-csv';
  exportButton.type = 'button';
  exportButton.textContent = '导出 CSV';
  const printButton = document.createElement('button');
  printButton.id = 'print-report';
  printButton.type = 'button';
  printButton.textContent = '打印报告';
  actions.append(addButton, exportButton, printButton);
  recordsEl.appendChild(actions);

  if (records.length > 0) {
    const realCount = records.filter((record) => /实像/.test(record.description)).length;
    const virtualCount = records.filter((record) => /虚像/.test(record.description)).length;
    const receivableCount = records.filter((record) => record.receivable).length;
    const findings: string[] = [];
    if (records.some((record) => /缩小/.test(record.description))) findings.push('出现了倒立缩小的实像');
    if (records.some((record) => /等大/.test(record.description))) findings.push('出现了倒立等大的实像');
    if (records.some((record) => /放大的实像/.test(record.description))) findings.push('出现了倒立放大的实像');
    if (records.some((record) => /虚像/.test(record.description))) findings.push('物距小于焦距时出现正立放大的虚像');
    if (records.some((record) => /平行光/.test(record.description))) findings.push('物距等于焦距时出射光趋于平行');
    const summary = document.createElement('div');
    summary.className = 'record-summary';
    summary.textContent = `自动总结：共 ${records.length} 次观测，其中实像 ${realCount} 次、虚像 ${virtualCount} 次，可由光屏承接 ${receivableCount} 次。${findings.join('；') || '继续改变物距，可以比较五种成像规律。'}。`;
    recordsEl.appendChild(summary);

    const chartTitle = document.createElement('h3');
    chartTitle.className = 'record-chart-title';
    chartTitle.textContent = '实验数据图表 · 物距 u / 像距 v';
    recordsEl.appendChild(chartTitle);
    const chart = svgEl('svg', { class: 'record-chart', viewBox: '0 0 320 190', role: 'img', 'aria-label': '物距与像距实验数据图表' });
    const left = 38, right = 308, top = 14, bottom = 158;
    const finiteV = records.flatMap((record) => record.v === null ? [] : [Math.abs(record.v)]);
    const maxValue = Math.max(8, ...records.map((record) => Math.abs(record.u)), ...finiteV);
    const scale = Math.min(maxValue, 80);
    const xOf = (u: number) => left + Math.max(0, Math.min(scale, u)) / scale * (right - left);
    const yOf = (v: number) => bottom - (Math.max(-scale, Math.min(scale, v)) + scale) / (2 * scale) * (bottom - top);
    chart.appendChild(svgEl('line', { x1: String(left), y1: String(yOf(0)), x2: String(right), y2: String(yOf(0)), class: 'chart-axis' }));
    chart.appendChild(svgEl('line', { x1: String(left), y1: String(top), x2: String(left), y2: String(bottom), class: 'chart-axis' }));
    chart.appendChild(svgEl('line', { x1: String(xOf(0)), y1: String(yOf(0)), x2: String(xOf(scale)), y2: String(yOf(scale)), class: 'chart-guide' }));
    const xLabel = text(right - 14, yOf(0) - 6, 'u', 'chart-label');
    const yLabel = text(left + 6, top + 10, 'v', 'chart-label');
    chart.append(xLabel, yLabel);
    records.forEach((record, index) => {
      const x = xOf(record.u);
      if (record.v === null) {
        chart.appendChild(svgEl('path', { d: `M ${x - 5} ${top + 4} L ${x + 5} ${top + 4} L ${x} ${top - 5} Z`, class: 'chart-infinity' }));
      } else {
        chart.appendChild(svgEl('circle', { cx: x.toFixed(1), cy: yOf(record.v).toFixed(1), r: '4', class: record.receivable ? 'chart-point receivable' : 'chart-point' }));
      }
      const label = text(x + 5, record.v === null ? top + 14 : yOf(record.v) - 6, `${index + 1}`, 'chart-point-label');
      chart.appendChild(label);
    });
    const scaleLabel = text(right - 2, bottom + 20, `0–${scale.toFixed(0)} cm`, 'chart-scale');
    scaleLabel.setAttribute('text-anchor', 'end');
    chart.appendChild(scaleLabel);
    recordsEl.appendChild(chart);
  }

  if (records.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '尚无记录。选择凸透镜场景后可记录物距、像距和性质。';
    recordsEl.appendChild(empty);
  }
  for (const record of records) {
    const row = document.createElement('div');
    row.className = 'record';
    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = '删除';
    del.dataset.del = record.id;
    del.addEventListener('click', () => {
      saveHistory();
      records = records.filter((item) => item.id !== record.id);
      updateShareUrl();
      refreshOptics();
    });
    const summary = document.createElement('b');
    summary.textContent = `u=${record.u.toFixed(1)} cm，v=${record.v === null ? '—' : record.v.toFixed(1) + ' cm'}`;
    const detail = document.createElement('div');
    detail.textContent = `${record.description}；${record.receivable ? '可承接' : '不可承接'}`;
    const input = document.createElement('input');
    input.dataset.note = record.id;
    input.value = record.observation;
    input.maxLength = MAX_OBSERVATION_LENGTH;
    input.placeholder = '补充观察结论';
    input.addEventListener('change', () => {
      const target = records.find((item) => item.id === record.id);
      if (!target) return;
      saveHistory();
      target.observation = sanitizeObservation(input.value);
      input.value = target.observation;
      updateShareUrl();
      refreshOptics();
    });
    row.append(del, summary, detail, input);
    recordsEl.appendChild(row);
  }

  printReportEl.replaceChildren();
  const heading = document.createElement('h1');
  heading.textContent = '几何光学实验报告';
  const preset = PRESETS.find((p) => p.id === activePreset);
  const presetTitle = document.createElement('h2');
  presetTitle.textContent = preset?.title ?? '自由实验';
  const conclusion = document.createElement('div');
  conclusion.className = 'print-conclusion';
  conclusion.textContent = records.length > 0
    ? `结论：共记录 ${records.length} 次实验观测。`
    : '结论：尚未记录实验观测。';
  printReportEl.append(heading, presetTitle);
  if (records.length === 0) {
    const empty = document.createElement('p');
    empty.textContent = '暂无实验记录';
    printReportEl.appendChild(empty);
  } else {
    const list = document.createElement('ol');
    for (const record of records) {
      const item = document.createElement('li');
      item.textContent = `物距 u=${record.u.toFixed(1)} cm；像距 v=${record.v === null ? '无穷远' : record.v.toFixed(1) + ' cm'}；性质：${record.description}；承接：${record.receivable ? '可承接' : '不可承接'}；观察：${record.observation || '无补充'}`;
      list.appendChild(item);
    }
    printReportEl.appendChild(list);
  }
  printReportEl.appendChild(conclusion);

  addButton.addEventListener('click', addRecord);
  exportButton.addEventListener('click', exportCsv);
  printButton.addEventListener('click', () => window.print());
}
function addRecord(): void {
  if (records.length >= MAX_SCENE_RECORDS) {
    snapHintEl.textContent = `最多保存 ${MAX_SCENE_RECORDS} 条记录`;
    return;
  }
  const lens = elements.find((e) => isLens(e.kind));
  const src = elements.find((e) => e.kind === 'f-source' || e.kind === 'point-source' || e.kind === 'fan-source');
  if (!lens || !src) return;
  saveHistory();
  const u = objectDistance(lens, src.position);
  const v = imageDistance(lens.params.f ?? 10, u);
  const trace = traceScene(elements);
  const receivable = screenCapturesImage(elements, lens, src, trace.screenHitsBySource);
  records.push({
    id: nextRecordId(),
    u,
    v,
    description: lensImageDescription(lens.params.f ?? 10, u),
    receivable,
    observation: '',
  });
  updateShareUrl();
  renderRecords();
  refreshOptics();
}
function exportCsv(): void {
  const header = '物距u(cm),像距v(cm),像的性质,可在光屏承接,观察结论';
  const csv = '\ufeff' + [
    header,
    ...records.map((r) => [
      r.u,
      r.v ?? '',
      r.description,
      r.receivable ? '是' : '否',
      r.observation,
    ].map(escapeCsvCell).join(',')),
  ].join('\r\n');
  const a = document.createElement('a');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.href = url;
  a.download = '凸透镜实验记录.csv';
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function loadPreset(id: string): void {
  const preset = PRESETS.find((p) => p.id === id);
  if (!preset) return;
  saveHistory();
  elements.length = 0;
  nodes.forEach((n) => n.remove());
  nodes.clear();
  records = [];
  activePreset = id;
  prediction = '';
  if (id === 'half-lens') selectInspectorTab('image');
  for (const p of preset.elements) {
    addElement(p.kind, { x: p.x, y: p.y }, 0, { ...defaultParams(p.kind), ...p.params }, false);
  }
  select(null);
  syncAll();
  updateShareUrl();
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
      if (isLens(sel.kind) && key === 'f') {
        sel.params.D = Math.min(sel.params.D ?? 6, maxLensAperture(val));
      }
      rebuildNode(sel);
      refreshOptics();
    },
    (deg) => {
      sel.rotation = (deg * Math.PI) / 180;
      updateNodeTransform(sel);
      refreshOptics();
    },
    () => removeElement(sel.id),
    beginParameterHistory,
    endParameterHistory,
    beginRotationHistory,
    endRotationHistory,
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

function addElement(kind: ElementKind, pos?: Vec2, rotDeg?: number, params?: Record<string, number>, recordHistory = true): OpticalElement | null {
  if (elements.length >= MAX_SCENE_ELEMENTS) {
    snapHintEl.textContent = `工作台最多放置 ${MAX_SCENE_ELEMENTS} 个元件`;
    return null;
  }
  if (recordHistory) saveHistory();
  const initialParams = { ...defaultParams(kind), ...params };
  if (isLens(kind)) {
    initialParams.D = Math.min(initialParams.D ?? 6, maxLensAperture(initialParams.f ?? 10));
  }
  if (kind === 'fan-source' || kind === 'parallel-source') {
    const meta = SOURCE_DEFS[kind].params.angle;
    initialParams.angle = Math.max(meta.min, Math.min(meta.max, initialParams.angle ?? meta.min));
    if (kind === 'parallel-source') {
      initialParams.angle = Math.max(
        -MAX_PARAXIAL_ANGLE_DEG,
        Math.min(MAX_PARAXIAL_ANGLE_DEG, initialParams.angle),
      );
    }
  }
  const el: OpticalElement = {
    id: nextId(), kind,
    position: constrainScenePosition(benchMode ? { x: pos?.x ?? 0, y: 0 } : (pos ?? { x: 0, y: 0 })),
    rotation: ((rotDeg ?? 0) * Math.PI) / 180,
    params: initialParams,
  };
  elements.push(el);
  ensureNode(el);
  updateNodeTransform(el);
  select(el.id);
  return el;
}

function removeElement(id: string): void {
  saveHistory();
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
  saveHistory();
  const absF = Math.abs(lens.params.f ?? 10);
  if (lens.kind === 'convex-lens' || lens.kind === 'plano-convex') {
    lens.kind = lens.kind === 'convex-lens' ? 'concave-lens' : 'plano-concave';
  } else {
    lens.kind = lens.kind === 'concave-lens' ? 'convex-lens' : 'plano-convex';
  }
  lens.params.f = lens.kind === 'concave-lens' || lens.kind === 'plano-concave'
    ? -absF
    : absF;
  rebuildNode(lens);
  select(lens.id);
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
  const { pos: snapped } = snapToAxis(constrainScenePosition(cm));
  const pos = benchMode ? { x: snapped.x, y: 0 } : snapped;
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
    const { pos: snappedPos, snapped } = snapToAxis(cm);
    const pos = benchMode ? { x: snappedPos.x, y: 0 } : snappedPos;
    if (!addElement(placing, pos, 0)) return;
    setPlacing(null);
    snapHintEl.textContent = snapped === 'axis' ? '已吸附到主光轴' : '';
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
  beginGesture();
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
  beginGesture();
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
    markGestureChanged();
    updateNodeTransform(el);
    refreshOptics();
    return;
  }
  if (!draggingId) return;
  const el = findEl(draggingId);
  if (!el) return;
  const raw = { x: cm.x + dragOffset.x, y: cm.y + dragOffset.y };
  let guideSnap: ReturnType<typeof snapToOpticalGuide> = { pos: raw, hint: null };
  if (!e.shiftKey) {
    const fSnap = snapFImageDistance(el, raw);
    guideSnap = fSnap.hint ? fSnap : snapToOpticalGuide(el, fSnap.pos);
  }
  const snapResult = e.shiftKey || guideSnap.lockHeight
    ? { pos: constrainScenePosition(guideSnap.pos), snapped: null }
    : snapToAxis(constrainScenePosition(guideSnap.pos));
  let pos = constrainScenePosition(snapResult.pos);
  if (benchMode && !e.shiftKey) pos = { x: pos.x, y: 0 };
  const { snapped } = snapResult;
  if (Math.abs(pos.x - el.position.x) > 1e-6 || Math.abs(pos.y - el.position.y) > 1e-6) markGestureChanged();
  el.position = pos;
  updateNodeTransform(el);
  axisLine.classList.toggle('active', snapped !== null);
  snapHintEl.textContent = guideSnap.hint ?? (snapped === 'axis' ? '已吸附到主光轴' : '');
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
  finishGesture();
  axisLine.classList.remove('active');
  if (!placing) snapHintEl.textContent = '';
}
window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);

window.addEventListener('keydown', (e) => {
  const target = e.target;
  const editingText = target instanceof HTMLElement &&
    (target.isContentEditable || target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement && target.type === 'text'));
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    if (editingText) return;
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
    return;
  }
  if (e.key === '?' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) { must<HTMLDialogElement>('shortcut-dialog').showModal(); return; }
  if (e.key >= '1' && e.key <= '4' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) { selectInspectorTab(['params', 'image', 'calc', 'records'][Number(e.key) - 1]); return; }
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
const presetList = must<HTMLDivElement>('preset-list');
presetList.innerHTML = PRESETS.map((p) => `<button type="button" data-preset="${p.id}" title="${p.goal}">${p.title}</button>`).join('');
presetList.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((button) => button.addEventListener('click', () => loadPreset(button.dataset.preset ?? 'free')));
inspectorTabs.forEach((tab) => tab.addEventListener('click', () => selectInspectorTab(tab.dataset.tab ?? 'params')));
drawGrid(gridGroup);
zoomInBtn.addEventListener('click', () => zoomBy(1.25));
zoomOutBtn.addEventListener('click', () => zoomBy(0.8));
zoomLabel.addEventListener('click', () => {
  Object.assign(view, { scale: 1, cx: BASE_W / 2, cy: BASE_H / 2 });
  applyView();
});
toggleLensBtn.addEventListener('click', toggleLensType);
document.getElementById('principal-rays')?.addEventListener('change', refreshOptics);
must<HTMLButtonElement>('undo').addEventListener('click', undo);
must<HTMLButtonElement>('redo').addEventListener('click', redo);
must<HTMLButtonElement>('projection').addEventListener('click', () => document.body.classList.toggle('projection'));
must<HTMLButtonElement>('contrast').addEventListener('click', () => document.body.classList.toggle('high-contrast'));
benchModeBtn.addEventListener('click', () => setBenchMode(!benchMode));
must<HTMLButtonElement>('mobile-panel-toggle').addEventListener('click', () => document.body.classList.toggle('panel-open'));
must<HTMLButtonElement>('close-shortcuts').addEventListener('click', () => must<HTMLDialogElement>('shortcut-dialog').close());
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
  if ((elements.length || records.length) && !window.confirm('确定清空当前工作台和实验记录吗？')) return;
  saveHistory();
  elements.length = 0;
  nodes.forEach((n) => n.remove());
  nodes.clear();
  records = [];
  selectedId = null;
  setPlacing(null);
  updateShareUrl();
  syncAll();
});

function loadInitial(): void {
  elements.length = 0;
  nodes.forEach((node) => node.remove());
  nodes.clear();
  records = [];
  selectedId = null;
  draggingId = null;
  rotatingId = null;
  gestureBefore = null;
  gestureChanged = false;
  parameterHistoryKey = null;
  rotationHistoryActive = false;
  pointers.clear();
  pinchDist = 0;
  panning = false;
  panLast = null;
  historyStack.clear();
  setPlacing(null);

  const data = decodeScenePayload(location.hash);
  prediction = '';
  if (data) {
    records = data.records ?? [];
    activePreset = PRESETS.some((preset) => preset.id === data.activePreset)
      ? data.activePreset!
      : 'lens';
    if (activePreset === 'half-lens') selectInspectorTab('image');
    for (const d of data.elements) {
      elements.push({
        id: d.id ?? nextId(), kind: d.kind,
        position: { x: d.pos[0], y: d.pos[1] },
        rotation: d.rot, params: { ...defaultParams(d.kind), ...d.params },
      });
    }
    syncAll();
    return;
  }
  activePreset = 'lens';
  addElement('fan-source', { x: -20, y: 0 }, 0, { wavelength: 0, rays: 16, angle: 40 }, false);
  addElement('convex-lens', { x: 0, y: 0 }, 0, { f: 10, D: 6, n: 1.5 }, false);
  addElement('screen', { x: 20, y: 0 }, 0, { W: 10 }, false);
  select(null);
}

loadInitial();
window.addEventListener('hashchange', loadInitial);
applyView();

/** 几何光学实验室 · 主入口 */
import type { ElementKind, OpticalElement } from './engine/elements.js';
import {
  defaultParams, elementLabel, isSpherical, isSample, type BoundaryReading, localToWorld, worldToLocal, maxLensAperture,
  MAX_PARAXIAL_ANGLE_DEG, SOURCE_DEFS, F_APERTURE_SAMPLES, intersect,
} from './engine/elements.js';
import type { Vec2 } from './engine/vector.js';
import { add, normalize, scale, sub } from './engine/vector.js';
import type { Segment } from './engine/ray.js';
import { traceScene, type FTransmission } from './engine/trace.js';
import {
  computeImages, isLens, isImagingElement, focalLength, objectDistance, imageDistance, axialPoint, lensImageDescription,
  measureFScreen, screenCapturesImage,
} from './engine/image.js';
import type { FScreenReading, ImageMarker } from './engine/image.js';
import {
  encodeScene, decodeScenePayload, nextId, escapeCsvCell,
  MAX_OBSERVATION_LENGTH, MAX_SCENE_RECORDS, MAX_SCENE_ELEMENTS, sanitizeObservation,
  constrainScenePosition, POSITION_LIMIT,
} from './engine/scene.js';
import type { ExperimentRecord } from './engine/scene.js';
import { drawApparentDepth, drawBoundary, drawMirror } from './render/experiments.js';
import { PRESETS, TELESCOPE_PRESET_ID, aimAtInterface } from './engine/presets.js';
import { viewBox, zoomAt, panView, fitView, edgeSpeed, BASE_W, BASE_H } from './engine/view.js';
import type { ViewState } from './engine/view.js';
import { createElementNode } from './render/elementViews.js';
import {
  SCALE, toPx, drawGrid, drawSegments, drawImages, drawScreenHits, drawFImage, clearGroup,
} from './render/sceneRenderer.js';
import { buildToolbox } from './ui/toolbox.js';
import { renderInspector, renderCalc } from './ui/inspector.js';
import { renderScreenView } from './ui/screenView.js';
import { HistoryStack } from './ui/history.js';
import { LIFE_QUESTIONS, renderHomeQuestions } from './ui/home.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function must<T extends Element>(id: string): T {
  const n = document.getElementById(id);
  if (!n) throw new Error(`缺少元素 #${id}`);
  return n as unknown as T;
}

const svg = must<SVGSVGElement>('workbench');
const home = must<HTMLElement>('home');
const app = must<HTMLElement>('app');
const questionGuide = must<HTMLElement>('question-guide');
const questionTitle = must<HTMLHeadingElement>('question-title');
const questionStep = must<HTMLParagraphElement>('question-step');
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
const principalGroup = svgEl('g', { id: 'principal-ray-layer' }) as SVGGElement;
raysGroup.after(principalGroup);
const recordsEl = must<HTMLDivElement>('records');
const printReportEl = must<HTMLElement>('print-report-content');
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
const NO_PRESET = ''; // 清空后没有选中项，区别于主动选择「自由探索」。
let activePreset = 'lens';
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
  axisLabel.setAttribute('x', (ax - 8).toFixed(2));
  axisLabel.setAttribute('y', '290');
  zoomLabel.textContent = `${Math.round(view.scale * 100)}%`;
  scheduleGrid();
}

/** 用 rAF 合并网格重绘，滚轮 / 捏合时保持流畅 */
function scheduleGrid(): void {
  if (gridRaf) return;
  gridRaf = requestAnimationFrame(() => {
    gridRaf = 0;
    const b = viewBox(view);
    drawGrid(gridGroup, b.x, b.y, b.x + b.w, b.y + b.h);
  });
}

/** 以视野中心为锚点缩放（按钮用） */
function zoomBy(factor: number): void {
  const vb = viewBox(view);
  Object.assign(view, zoomAt(view, { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 }, factor));
  applyView();
}

function resetView(): void {
  Object.assign(view, { scale: 1, cx: BASE_W / 2, cy: BASE_H / 2 });
  applyView();
}

function fitWorkbench(automatic = false): void {
  if (!elements.length) return resetView();
  // 使用 SVG 实际包围盒，包含旋转后的元件、像和实验标注，排除无限延伸的光线和主光轴。
  const bounds = elementsGroup.getBBox();
  let left = bounds.x, top = bounds.y, right = left + bounds.width, bottom = top + bounds.height;
  const extras = svg.querySelectorAll<SVGGraphicsElement>(
    '#images > *, #screen-hits .screen-f-image, .mirror-image, .lab-label, .focus-label, .rotate-ring, .grazing',
  );
  for (const item of extras) {
    const b = item.getBBox();
    // 物体接近焦点时，极远的理论像不能把工作台缩成一点。
    if (b.x < bounds.x - BASE_W * 2 || b.x + b.width > bounds.x + bounds.width + BASE_W * 2 ||
        b.y < bounds.y - BASE_H * 2 || b.y + b.height > bounds.y + bounds.height + BASE_H * 2) continue;
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.width);
    bottom = Math.max(bottom, b.y + b.height);
  }
  // 轴线右端的文字和箭头需要独立留白。
  if (!svg.classList.contains('refraction-lab')) right += 46;
  const fitted = fitView(view, { x: left, y: top, w: right - left, h: bottom - top }, automatic);
  if (fitted === view) return;
  Object.assign(view, fitted);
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
  const lens = elements.find((e) => isImagingElement(e.kind));
  if (lens && isSpherical(lens.kind) && fSource && el === fSource && focalLength(lens) > 0) {
    const local = worldToLocal(lens, raw);
    const target = [focalLength(lens), lens.params.R].find((d) => Math.abs(d + local.x) < FOCUS_SNAP);
    if (target) return { pos: localToWorld(lens, { x: -target, y: local.y }), hint: `物距 u = ${target} cm` };
  }
  if (!fSource || !lens || isSpherical(lens.kind) || !['f-source', 'screen', 'convex-lens', 'concave-lens', 'plano-convex', 'plano-concave'].includes(el.kind)) {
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

function drawOverlay(images: ImageMarker[], segments: Segment[], blockedId?: string): void {
  clearGroup(overlayGroup);
  if (elements.length === 0) {
    overlayGroup.appendChild(text(400, 300, '点击左侧工具库添加元件', 'empty-hint'));
    return;
  }
  const sel = findEl(selectedId);
  if (!sel) return;
  const p = toPx(sel.position);
  const dedicated = (sel.kind === 'prism' && activePreset === 'tir-prism') || isSample(sel.kind) || (isSpherical(sel.kind) && elements.some((el) => el.kind === 'f-source'));

  // 名称
  if (!dedicated) overlayGroup.appendChild(text(p.x + 6, p.y - 10, elementLabel(sel.kind), 'el-name'));

  // 虚像：画反向延长虚线。优先从光线离开元件的位置（透镜面 / 镜面）
  // 连到像点，符合"折射（反射）光线反向延长过像点"的几何关系。
  const imgMark = images.find((m) => m.elementId === sel.id);
  if (!dedicated && imgMark && imgMark.type === 'virtual') {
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
  else if (!dedicated && isSpherical(sel.kind)) f = focalLength(sel);

  if (f !== null && Math.abs(f) > 1e-6) {
    const side = isSpherical(sel.kind) ? -1 : 1;
    const marks: Array<[number, string]> = [[side*f, 'F'], [side*2*f, '2F']];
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
        if (sel.id !== blockedId && v !== null && Number.isFinite(v)) {
          drawDistLine(sel.position, axialPoint(sel, side*v), `v=${v.toFixed(1)}`, 'v');
        }
      }
    }
  }

  // 旋转手柄
  const handleR = sel.kind === 'semicircle' ? sel.params.radius + 2.4
    : sel.kind === 'prism' && dedicated ? sel.params.H/2 + 7.5
    : Math.max(3, ((sel.params.D ?? sel.params.w ?? sel.params.W ?? 6) / 2) + 1.5);
  const hp = toPx(localToWorld(sel, { x: 0, y: -handleR }));
  overlayGroup.appendChild(circle(hp.x, hp.y, 9, 'rotate-ring'));
  const handle = circle(hp.x, hp.y, 6, 'rotate-handle');
  handle.setAttribute('data-id', sel.id);
  overlayGroup.appendChild(handle);
}

/* ---------- 渲染 ---------- */
let opticsRaf = 0;
let fitAfterRender = false;

/** 参数变化时用 rAF 合并重算，拖拽 / 滑块下保持流畅 */
function refreshOptics(): void {
  if (opticsRaf) return;
  opticsRaf = requestAnimationFrame(() => {
    opticsRaf = 0;
    renderOptics();
    if (fitAfterRender) {
      fitAfterRender = false;
      fitWorkbench(true);
    }
  });
}

let boundaries = new Map<string, BoundaryReading>();

function currentSample(): OpticalElement | undefined {
  const selected = findEl(selectedId);
  if (selected && isSample(selected.kind)) return selected;
  if (activePreset === 'tir-prism') return elements.find((el) => el.kind === 'prism');
  return elements.find((el) => isSample(el.kind));
}

function obstructionMessage(transmission: FTransmission): string {
  if (transmission.obstruction === 'full') return '成像光线被完全遮挡，无法成像。';
  if (transmission.obstruction === 'partial') return '部分物点的光线受阻，无法形成完整的 F 像。';
  return '';
}

function renderOptics(): void {
  presetList.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => {
    btn.setAttribute('aria-current', String(btn.dataset.preset === activePreset));
  });
  const result = traceScene(elements);
  boundaries = result.boundaries;
  const firstLens = elements.find((el) => isImagingElement(el.kind));
  const source = elements.find((el) => el.kind === 'f-source');
  const mirror = firstLens && isSpherical(firstLens.kind) && source ? firstLens : null;
  const sample = currentSample();
  const boundary = sample && boundaries.get(sample.id);
  const guided = sample && elements.some((el) => el.kind === 'point-source') && !firstLens;
  svg.classList.toggle('refraction-lab', !!guided);
  svg.classList.toggle('mirror-lab', !!mirror);
  const checkbox = must<HTMLInputElement>('principal-rays');
  const title = must<HTMLLabelElement>('principal-toggle');
  svg.classList.toggle('all-samples', !!mirror && checkbox.checked);
  title.hidden = !!guided;
  must<HTMLSpanElement>('principal-label').textContent = mirror ? ' 显示全部采样光线' : ' 显示凸透镜三条主光线';
  drawSegments(raysGroup, mirror && !checkbox.checked ? result.segments.filter((seg) => seg.guide !== false) : result.segments);
  const { transmission } = result;
  const warning = obstructionMessage(transmission);
  const blockedId = warning ? firstLens?.id : undefined;
  const images = computeImages(elements).filter((image) => image.elementId !== blockedId);
  const reading = measureFScreen(elements, result.screenHitsBySource);
  drawImages(imagesGroup, mirror
    ? images.filter((image) => image.elementId !== firstLens?.id) : images);
  drawScreenHits(screenGroup, result.screenHits, elements);
  drawPrincipalRays();
  if (!warning && reading?.outline) drawFImage(screenGroup, reading.outline, reading.brightness);
  const sel = findEl(selectedId);
  const target = guided && (!sel || sel.kind === 'point-source') ? sample :
    mirror && (!sel || sel.kind === 'f-source') ? mirror : sel;
  if (warning && target?.id === blockedId) {
    calcEl.textContent = warning;
  } else renderCalc(calcEl, target ?? null, elements, images, result.screenHits, target && boundaries.get(target.id));
  drawOverlay(images, result.segments, blockedId);
  if (guided && boundary) {
    drawBoundary(overlayGroup, boundary, sample);
    if (sample.kind === 'water-tank') drawApparentDepth(overlayGroup, boundary, sample, result.segments);
  }
  if (mirror && source) drawMirror(overlayGroup, mirror, source, result.segments, transmission);
  renderScreenView(screenViewSvg, screenViewInfo, toggleLensBtn, elements, reading, result, warning,
    activePreset === TELESCOPE_PRESET_ID);
  updateShareUrl();
  renderTaskCard(reading, warning);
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
  delete taskCardEl.dataset.setup;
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

function renderBlockerTask(lens: OpticalElement, board: OpticalElement, reading: FScreenReading | null, warning: string): void {
  const choices = ['只剩上半部', '只剩下半部', '完整但变暗', '完全消失'];
  const ask = reading?.outline && reading.brightness === 1;
  const half = reading?.outline && reading.pointCounts.every((n) => n === F_APERTURE_SAMPLES / 2);
  const result = warning || (half ? '每个物点仍有一半光线通过透镜，像完整但变暗。' : '拖动遮光板，比较像的完整性和亮度。');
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
  fitAfterRender = true;
  select(source.id);
  updateShareUrl();
  refreshOptics();
}

function renderLensLawsTask(lens: OpticalElement, source: OpticalElement, warning: string): void {
  const active = currentLensLaw(lens, source);
  taskCardEl.innerHTML = `<strong>五种成像规律</strong><div>${warning || '依次改变物距，观察右侧成像性质和光屏能否承接。'}</div>
    <div class="law-actions">${LENS_LAWS.map((law, index) => `<button type="button" data-law="${index}" class="${index === active ? 'active' : ''}">${law.label}</button>`).join('')}</div>
    <table class="law-table"><thead><tr><th>物距</th><th>成像结论</th></tr></thead><tbody>${LENS_LAWS.map((law, index) => `<tr class="${index === active ? 'active' : ''}"><td>${law.label}</td><td>${law.result}</td></tr>`).join('')}</tbody></table>`;
  taskCardEl.querySelectorAll<HTMLButtonElement>('[data-law]').forEach((button) => {
    button.addEventListener('click', () => {
      saveHistory();
      selectLensLaw(Number(button.dataset.law));
    });
  });
}

function renderAngleTask(sample: OpticalElement, source: OpticalElement): void {
  const tir = sample.kind === 'semicircle';
  const b = boundaries.get(sample.id);
  const angle = b?.incident ?? 0;
  const critical = Math.asin(1 / sample.params.n) * 180 / Math.PI;
  const setAngle = (deg: number) => {
    aimAtInterface(source, sample, deg);
    source.position = constrainScenePosition(source.position);
    updateNodeTransform(source);
    if (selectedId === source.id) refreshInspector();
    refreshOptics();
  };
  // 保留正在拖动的滑块及键盘焦点。
  if (taskCardEl.dataset.setup !== sample.id + ':' + source.id) {
    taskCardEl.dataset.setup = sample.id + ':' + source.id;
    taskCardEl.innerHTML = `<strong>${tir ? '探究全反射临界角' : '测量折射率'}</strong>
      <label class="angle-control">入射角 i <output></output>
        <input aria-label="入射角" type="range" min="0" max="85" step="0.1" /></label>
      <div class="law-actions angle-actions"></div>
      <div class="hint">${tir ? '光沿半径射入，观察直径面上的折射光何时消失。' : '以法线为基准读角，记录六组数据，比较正弦比。'}</div>
      <button class="sample-record" type="button"></button>`;
    const slider = taskCardEl.querySelector('input')!;
    slider.oninput = () => { beginParameterHistory('incidence'); setAngle(Number(slider.value)); };
    slider.onchange = slider.onblur = endParameterHistory;
    taskCardEl.querySelector('button')!.onclick = addRecord;
  }
  taskCardEl.querySelector('input')!.value = String(angle);
  taskCardEl.querySelector('output')!.textContent = b ? angle.toFixed(2) + '°' : '重新瞄准';
  const options = tir ? [30, critical, 45, 60] : [10,20,30,40,50,60];
  const actions = taskCardEl.querySelector<HTMLElement>('.angle-actions')!;
  actions.style.gridTemplateColumns = tir ? '1fr 1.65fr 1fr 1fr' : 'repeat(6,1fr)';
  actions.innerHTML = options.map((deg,i) =>
    `<button type="button" class="${b && Math.abs(angle - deg) < 1e-6 ? 'active' : ''}">${tir && i === 1 ? '临界角' : deg + '°'}</button>`).join('');
  actions.querySelectorAll('button').forEach((btn, i) => {
    btn.onclick = () => { saveHistory(); fitAfterRender = true; setAngle(options[i]); };
  });
  const button = taskCardEl.querySelector<HTMLButtonElement>('.sample-record')!;
  button.disabled = !b || records.length >= MAX_SCENE_RECORDS;
  button.textContent = `记录本次测量 · 已记 ${records.length} 组`;
}

function setMirrorObjectDistance(mirror: OpticalElement, source: OpticalElement, distance: number): void {
  source.position = constrainScenePosition(localToWorld(mirror, { x: -distance, y: source.params.height / 2 }));
  source.rotation = mirror.rotation;
  updateNodeTransform(source);
  fitAfterRender = true;
  select(mirror.id);
}

function renderMirrorTask(mirror: OpticalElement, src: OpticalElement, warning: string): void {
  const f = focalLength(mirror);
  const u = objectDistance(mirror, src.position);
  const options = f > 0 ? LENS_LAWS.map((law) => ({ label: law.label, distance: law.u*f/8 }))
    : [3,2,1,0.5].map((multiple) => ({ label: `${multiple} |f|`, distance: -multiple*f }));
  const magnified = !warning && f > 0 && u > 1e-6 && u < f - 1e-6;
  const explanation = magnified
    ? '同一物点的反射光在镜前散开。沿反射光往回看，两条虚线在镜后相交，交点就是这个物点的虚像。比较两个 F，虚像正立而且更大。'
    : '沿主光轴拖动 F 光源。实线表示光路，虚线表示反向延长线或虚像。';
  taskCardEl.innerHTML = `<strong>${elementLabel(mirror.kind)} · F 光源</strong>
    <div class="law-actions mirror-actions">${options.map(({label,distance}) =>
      `<button type="button" class="${Math.abs(distance-u)<1e-6 ? 'active' : ''}">${label}</button>`).join('')}</div>
    <div>${warning || (u <= 1e-6 ? '将物体移至镜前。' : lensImageDescription(f,u))}</div>
    <div class="hint">${explanation}作图采用近轴近似。</div>`;
  taskCardEl.querySelectorAll('button').forEach((btn,i) => {
    btn.onclick = () => {
      saveHistory();
      setMirrorObjectDistance(mirror, src, options[i].distance);
    };
  });
}

function renderTaskCard(reading: FScreenReading | null, warning: string): void {
  const src = elements.find((e) => e.kind === 'f-source');
  // 常规工作台同样默认高亮凸透镜预设，只有布置了 F 物体才显示对焦提示。
  const question = LIFE_QUESTIONS.find(({ preset }) => preset === activePreset && (preset !== 'lens' || src));
  questionGuide.hidden = !question;
  if (question && questionTitle.textContent !== question.title) {
    questionTitle.textContent = question.title;
    questionStep.textContent = question.step;
  }
  const preset = PRESETS.find((p) => p.id === activePreset) ?? PRESETS.find((p) => p.id === 'free')!;
  const sample = currentSample();
  const beam = elements.find((el) => el.kind === 'point-source');
  const optic = elements.find((el) => isImagingElement(el.kind));
  if (sample && isSample(sample.kind) && beam && !optic) return renderAngleTask(sample, beam);
  delete taskCardEl.dataset.setup;
  if (optic && isSpherical(optic.kind) && src) return renderMirrorTask(optic, src, warning);
  const lens = elements.find((e) => isLens(e.kind));
  const board = elements.find((e) => e.kind === 'blocker');
  if (preset.id === 'half-lens' && lens && board && src) {
    renderBlockerTask(lens, board, reading, warning);
    return;
  }
  if (preset.id === 'lens-laws' && lens && src) {
    renderLensLawsTask(lens, src, warning);
    return;
  }
  const f = lens?.params.f ?? 0;
  const atTwoF = !!lens && !!src && f > 0 &&
    Math.abs(objectDistance(lens, src.position) - 2 * f) < 0.6;
  const done = !warning && preset.id === 'lens' && atTwoF && reading?.outline;
  taskCardEl.innerHTML = `<strong>${preset.title}</strong><div>${warning || preset.goal}</div><div class="hint">提示：${preset.hint}</div>${done ? '<div class="task-done">✓ 已完成：u = v = 2f，得到倒立等大的清晰实像。</div><button id="task-restart">重新开始</button>' : ''}`;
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

  const imageRecords = records.filter((record) => record.kind !== 'angle');
  const angleRecords = records.filter((record) => record.kind === 'angle');
  if (angleRecords.length > 0) {
    const table = document.createElement('table');
    table.className = 'law-table measurement-table';
    table.innerHTML = '<thead><tr><th>组</th><th>i / °</th><th>γ / °</th><th>正弦比</th></tr></thead>';
    const body = table.createTBody();
    angleRecords.forEach((r, i) => {
      const row = body.insertRow();
      for (const cell of [String(i+1), r.incident.toFixed(2), r.refracted?.toFixed(2) ?? '—', r.ratio?.toFixed(3) ?? '—']) {
        row.insertCell().textContent = cell;
      }
    });
    recordsEl.append(table);
  }
  if (imageRecords.length > 0) {
    const realCount = imageRecords.filter((record) => /实像/.test(record.description)).length;
    const virtualCount = imageRecords.filter((record) => /虚像/.test(record.description)).length;
    const receivableCount = imageRecords.filter((record) => record.receivable).length;
    const findings: string[] = [];
    if (imageRecords.some((record) => /缩小的实像/.test(record.description))) findings.push('出现了倒立缩小的实像');
    if (imageRecords.some((record) => /等大/.test(record.description))) findings.push('出现了倒立等大的实像');
    if (imageRecords.some((record) => /放大的实像/.test(record.description))) findings.push('出现了倒立放大的实像');
    if (imageRecords.some((record) => /放大的虚像/.test(record.description))) findings.push('物距小于焦距时出现正立放大的虚像');
    if (imageRecords.some((record) => /缩小的虚像/.test(record.description))) findings.push('出现了正立缩小的虚像');
    if (imageRecords.some((record) => /平行光/.test(record.description))) findings.push('物距等于焦距时出射光趋于平行');
    const summary = document.createElement('div');
    summary.className = 'record-summary';
    summary.textContent = `自动总结：共 ${imageRecords.length} 次观测，其中实像 ${realCount} 次、虚像 ${virtualCount} 次，可由光屏承接 ${receivableCount} 次。${findings.join('；') || '继续改变物距，可以比较五种成像规律。'}。`;
    recordsEl.appendChild(summary);

    const chartTitle = document.createElement('h3');
    chartTitle.className = 'record-chart-title';
    chartTitle.textContent = '实验数据图表 · 物距 u / 像距 v';
    recordsEl.appendChild(chartTitle);
    const chart = svgEl('svg', { class: 'record-chart', viewBox: '0 0 320 190', role: 'img', 'aria-label': '物距与像距实验数据图表' });
    const left = 38, right = 308, top = 14, bottom = 158;
    const finiteV = imageRecords.flatMap((record) => record.v === null ? [] : [Math.abs(record.v)]);
    const maxValue = Math.max(8, ...imageRecords.map((record) => Math.abs(record.u)), ...finiteV);
    const scale = Math.min(maxValue, 80);
    const xOf = (u: number) => left + Math.max(0, Math.min(scale, u)) / scale * (right - left);
    const yOf = (v: number) => bottom - (Math.max(-scale, Math.min(scale, v)) + scale) / (2 * scale) * (bottom - top);
    chart.appendChild(svgEl('line', { x1: String(left), y1: String(yOf(0)), x2: String(right), y2: String(yOf(0)), class: 'chart-axis' }));
    chart.appendChild(svgEl('line', { x1: String(left), y1: String(top), x2: String(left), y2: String(bottom), class: 'chart-axis' }));
    chart.appendChild(svgEl('line', { x1: String(xOf(0)), y1: String(yOf(0)), x2: String(xOf(scale)), y2: String(yOf(scale)), class: 'chart-guide' }));
    const xLabel = text(right - 14, yOf(0) - 6, 'u', 'chart-label');
    const yLabel = text(left + 6, top + 10, 'v', 'chart-label');
    chart.append(xLabel, yLabel);
    imageRecords.forEach((record, index) => {
      if (record.obstructed) return;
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
    empty.textContent = '可记录物距与像距，或入射角、折射角和正弦比。';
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
    summary.textContent = record.kind === 'angle' ? angleSummary(record) : `u=${record.u.toFixed(1)} cm，v=${record.v === null ? '—' : record.v.toFixed(1) + ' cm'}`;
    const detail = document.createElement('div');
    detail.textContent = record.kind === 'angle' ? record.description
      : /面镜/.test(record.description) ? `${record.description} · ${record.receivable ? '光屏已接收' : '光屏未接收'}`
      : `${record.description}；${record.receivable ? '可承接' : '不可承接'}`;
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
      renderPrintReport();
    });
    row.append(del, summary, detail, input);
    recordsEl.appendChild(row);
  }

  renderPrintReport();
  addButton.addEventListener('click', addRecord);
  exportButton.addEventListener('click', exportCsv);
  printButton.addEventListener('click', () => window.print());
}

function renderPrintReport(): void {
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
      item.textContent = record.kind === 'angle'
        ? `${record.description} · ${angleSummary(record)} · 正弦比 ${record.ratio?.toFixed(3) ?? '—'} ${record.observation}`
        : `物距 u=${record.u.toFixed(1)} cm；像距 v=${record.obstructed ? '—' : record.v === null ? '无穷远' : record.v.toFixed(1) + ' cm'}；性质：${record.description}；承接：${record.receivable ? '可承接' : '不可承接'}；观察：${record.observation || '无补充'}`;
      list.appendChild(item);
    }
    printReportEl.appendChild(list);
  }
  printReportEl.appendChild(conclusion);
}
function angleSummary(r: Extract<ExperimentRecord, { kind: 'angle' }>): string {
  return `i = ${r.incident.toFixed(2)}°，γ = ${r.refracted === null ? '—' : r.refracted.toFixed(2) + '°'}`;
}

function addRecord(): void {
  if (records.length >= MAX_SCENE_RECORDS) {
    snapHintEl.textContent = `最多保存 ${MAX_SCENE_RECORDS} 条记录`;
    return;
  }
  const lens = elements.find((e) => isImagingElement(e.kind));
  const src = elements.find((e) => e.kind === 'f-source' || e.kind === 'point-source' || e.kind === 'fan-source');
  const sample = currentSample();
  if (sample && !lens) {
    const b = traceScene(elements).boundaries.get(sample.id);
    if (!b) return;
    saveHistory();
    const state = b.refracted === null ? '全反射' : b.refracted === 90 ? '临界角' : b.inside ? '射向空气' : '从空气入射';
    records.push({ id: nextRecordId(), kind: 'angle', incident: b.incident, refracted: b.refracted, ratio: b.ratio,
      description: `${elementLabel(sample.kind)} n=${Number(b.index.toFixed(4))} · ${state}`, observation: '' });
    updateShareUrl();
    refreshOptics();
    return;
  }
  if (!lens || !src) return;
  saveHistory();
  const u = objectDistance(lens, src.position);
  const v = imageDistance(focalLength(lens), u);
  const trace = traceScene(elements);
  const warning = src.kind === 'f-source' ? obstructionMessage(trace.transmission) : '';
  const receivable = !warning && screenCapturesImage(elements, lens, src, trace.screenHitsBySource);
  records.push({
    id: nextRecordId(),
    u,
    v: warning ? null : v,
    ...(warning ? { obstructed: true } : {}),
    description: warning || (isSpherical(lens.kind) && u <= 1e-6 ? '物体未放在镜前'
      : (isSpherical(lens.kind) ? elementLabel(lens.kind) + ' · ' : '') + lensImageDescription(focalLength(lens), u)),
    receivable,
    observation: '',
  });
  updateShareUrl();
  renderRecords();
}
function exportCsv(): void {
  const angles = records.some((r) => r.kind === 'angle');
  const header = '物距u(cm),像距v(cm),实验现象,光屏已承接,观察结论' + (angles ? ',入射角i(°),折射角γ(°),正弦比' : '');
  const csv = '\ufeff' + [
    header,
    ...records.map((r) => (r.kind === 'angle'
      ? ['', '', r.description, '', r.observation, r.incident.toFixed(4), r.refracted?.toFixed(4) ?? '', r.ratio?.toFixed(4) ?? '']
      : [r.u, r.v ?? '', r.description, r.receivable ? '是' : '否', r.observation, ...(angles ? ['','',''] : [])]
    ).map(escapeCsvCell).join(',')),
  ].join('\r\n');
  const a = document.createElement('a');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.href = url;
  a.download = '光学实验记录.csv';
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
  setPlacing(null);
  if (isSpherical(id)) must<HTMLInputElement>('principal-rays').checked = false;
  if (id === 'half-lens' || id === TELESCOPE_PRESET_ID || isSpherical(id)) selectInspectorTab('image');
  if (['tir','tir-prism','water-index','glass-index'].includes(id)) selectInspectorTab('calc');
  for (const p of preset.elements) {
    addElement(p.kind, { x: p.x, y: p.y }, p.rotation ?? 0, { ...defaultParams(p.kind), ...p.params }, false);
  }
  const experiment = elements.find((el) => isSpherical(el.kind) ||
    (el.kind === 'prism' && (id === 'tir-prism' || id === TELESCOPE_PRESET_ID)) || (isSample(el.kind) && id !== 'glass'));
  fitAfterRender = true;
  select(experiment?.id ?? null);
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
    position: constrainScenePosition(pos ?? { x: 0, y: 0 }),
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
  const lens = elements.find((e) => isImagingElement(e.kind));
  if (lens && isSpherical(lens.kind)) {
    saveHistory();
    lens.kind = lens.kind === 'concave-mirror' ? 'convex-mirror' : 'concave-mirror';
    lens.params.R *= -1;
    if (isSpherical(activePreset)) activePreset = lens.kind;
    rebuildNode(lens);
    select(lens.id);
    return;
  }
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
  const { pos } = snapToAxis(constrainScenePosition(cm));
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
    stopEdgePan();
    finishGesture();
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
  if (placing || spaceDown || e.button !== 0 || pointers.size) return;
  const target = (e.target as Element).closest('.element') as SVGGElement | null;
  const id = target?.getAttribute('data-id');
  const el = findEl(id);
  if (!el) { select(null); return; }
  beginGesture();
  const box = svg.viewBox.baseVal;
  view.cx = box.x + box.width / 2;
  view.cy = box.y + box.height / 2;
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
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const dx = (e.clientX - panLast.x) / ctm.a;
    const dy = (e.clientY - panLast.y) / ctm.d;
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
  moveDraggedElement(el, cm, e.shiftKey);
  updateEdgePan(e);
});

function moveDraggedElement(el: OpticalElement, cm: Vec2, shiftKey: boolean): void {
  const raw = { x: cm.x + dragOffset.x, y: cm.y + dragOffset.y };
  let guideSnap: ReturnType<typeof snapToOpticalGuide> = { pos: raw, hint: null };
  if (!shiftKey) {
    const fSnap = snapFImageDistance(el, raw);
    guideSnap = fSnap.hint ? fSnap : snapToOpticalGuide(el, fSnap.pos);
  }
  const snapResult = shiftKey || guideSnap.lockHeight
    ? { pos: constrainScenePosition(guideSnap.pos), snapped: null }
    : snapToAxis(constrainScenePosition(guideSnap.pos));
  const pos = constrainScenePosition(snapResult.pos);
  const { snapped } = snapResult;
  if (Math.abs(pos.x - el.position.x) > 1e-6 || Math.abs(pos.y - el.position.y) > 1e-6) markGestureChanged();
  el.position = pos;
  updateNodeTransform(el);
  axisLine.classList.toggle('active', snapped !== null);
  snapHintEl.textContent = guideSnap.hint ?? (snapped === 'axis' ? '已吸附到主光轴' : '');
  refreshOptics();
}

let edgeFrame = 0;
let edgeTime = 0;
let edgePointer: PointerEvent | null = null;

function stopEdgePan(): void {
  cancelAnimationFrame(edgeFrame);
  edgeFrame = 0;
  edgePointer = null;
}

function updateEdgePan(e: PointerEvent): void {
  edgePointer = e;
  if (!edgeFrame) {
    edgeTime = performance.now();
    edgeFrame = requestAnimationFrame(panAtEdge);
  }
}

function panAtEdge(now: number): void {
  edgeFrame = 0;
  const e = edgePointer;
  const el = findEl(draggingId);
  if (!e || !el || pointers.size !== 1 || panning || rotatingId) return;
  const rect = svg.getBoundingClientRect();
  const ctm = svg.getScreenCTM();
  if (!ctm) return;
  const dt = Math.min(50, Math.max(0, now - edgeTime)) / 1000;
  edgeTime = now;
  const vx = edgeSpeed(e.clientX - rect.left, rect.width);
  const vy = edgeSpeed(e.clientY - rect.top, rect.height);
  // 触及场景边界后只停止对应方向，仍可沿边界拖动。
  const speedX = Math.sign(vx) * el.position.x >= POSITION_LIMIT ? 0 : vx;
  const speedY = -Math.sign(vy) * el.position.y >= POSITION_LIMIT ? 0 : vy;
  if (!speedX && !speedY) return;
  const dx = speedX * dt / ctm.a;
  const dy = speedY * dt / ctm.d;
  Object.assign(view, panView(view, -dx, -dy));
  applyView();
  const cm = eventToCm(e);
  coordEl.textContent = `坐标：(${cm.x.toFixed(1)}, ${cm.y.toFixed(1)}) cm`;
  moveDraggedElement(el, cm, e.shiftKey);
  edgeFrame = requestAnimationFrame(panAtEdge);
}

// 松手后将跨出画布的元件移回可见范围，不改变其世界坐标。
function revealDraggedElement(): void {
  const node = draggingId && nodes.get(draggingId);
  const ctm = svg.getScreenCTM();
  if (!node || !ctm || !gestureChanged) return;
  const box = node.getBoundingClientRect();
  const rect = svg.getBoundingClientRect();
  const correction = (start: number, end: number, low: number, high: number) =>
    end - start > high - low - 16 ? (start + end - low - high) / 2
      : Math.min(0, start - low - 8) + Math.max(0, end - high + 8);
  const dx = correction(box.left, box.right, rect.left, rect.right);
  const dy = correction(box.top, box.bottom, rect.top, rect.bottom);
  if (dx || dy) {
    Object.assign(view, panView(view, -dx / ctm.a, -dy / ctm.d));
    applyView();
  }
}

function endPointer(e: PointerEvent): void {
  stopEdgePan();
  if (e.type === 'pointerup') revealDraggedElement();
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
window.addEventListener('blur', () => {
  stopEdgePan();
  pointers.clear();
  draggingId = rotatingId = null;
  spaceDown = panning = false;
  svg.classList.remove('space', 'panning');
  finishGesture();
});

window.addEventListener('keydown', (e) => {
  if (app.hidden) return;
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
presetList.innerHTML = PRESETS.filter((p) => p.id !== TELESCOPE_PRESET_ID)
  .map((p) => `<button type="button" data-preset="${p.id}" title="${p.goal}">${p.title}</button>`).join('');
presetList.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((button) => button.addEventListener('click', () => loadPreset(button.dataset.preset ?? 'free')));
inspectorTabs.forEach((tab) => tab.addEventListener('click', () => selectInspectorTab(tab.dataset.tab ?? 'params')));
drawGrid(gridGroup);
zoomInBtn.addEventListener('click', () => zoomBy(1.25));
zoomOutBtn.addEventListener('click', () => zoomBy(0.8));
zoomLabel.addEventListener('click', resetView);
must<HTMLButtonElement>('zoom-fit').addEventListener('click', () => fitWorkbench());
toggleLensBtn.addEventListener('click', toggleLensType);
document.getElementById('principal-rays')?.addEventListener('change', refreshOptics);
must<HTMLButtonElement>('undo').addEventListener('click', undo);
must<HTMLButtonElement>('redo').addEventListener('click', redo);
for (const [id, className] of [['projection', 'projection'], ['contrast', 'high-contrast']] as const) {
  const button = must<HTMLButtonElement>(id);
  button.addEventListener('click', () => {
    button.setAttribute('aria-pressed', String(document.body.classList.toggle(className)));
  });
}
const mobilePanelToggle = must<HTMLButtonElement>('mobile-panel-toggle');
mobilePanelToggle.addEventListener('click', () => {
  const open = document.body.classList.toggle('panel-open');
  mobilePanelToggle.setAttribute('aria-expanded', String(open));
});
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
  activePreset = NO_PRESET;
  prediction = '';
  selectedId = null;
  setPlacing(null);
  updateShareUrl();
  syncAll();
});

function loadInitial(data: ReturnType<typeof decodeScenePayload>): void {
  stopEdgePan();
  delete taskCardEl.dataset.setup;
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
  selectInspectorTab('params');

  prediction = '';
  if (data) {
    records = data.records ?? [];
    activePreset = data.activePreset === NO_PRESET || PRESETS.some((preset) => preset.id === data.activePreset)
      ? data.activePreset!
      : 'lens';
    if (activePreset === 'half-lens' || activePreset === TELESCOPE_PRESET_ID || isSpherical(activePreset)) selectInspectorTab('image');
    if (['tir','tir-prism','water-index','glass-index'].includes(activePreset)) selectInspectorTab('calc');
    for (const d of data.elements) {
      elements.push({
        id: d.id ?? nextId(), kind: d.kind,
        position: { x: d.pos[0], y: d.pos[1] },
        rotation: d.rot, params: { ...defaultParams(d.kind), ...d.params },
      });
    }
    if (activePreset === TELESCOPE_PRESET_ID) {
      fitAfterRender = true;
      select(elements.find((el) => el.kind === 'prism')?.id ?? null);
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

function openRoute(moveFocus = false): void {
  const hash = location.hash;
  const showHome = !hash || hash === '#home';
  home.hidden = !showHome;
  app.hidden = showHome;
  if (moveFocus) {
    window.scrollTo(0, 0);
    document.body.classList.remove('panel-open');
    mobilePanelToggle.setAttribute('aria-expanded', 'false');
  }
  if (showHome) {
    renderHomeQuestions(must<HTMLElement>('question-list'));
    if (moveFocus) must<HTMLElement>('home-title').focus();
    return;
  }

  const question = LIFE_QUESTIONS.find(({ preset }) => hash === `#experiment=${preset}`);
  const preset = question?.preset ?? (hash === '#experiment=tir-prism' ? 'tir-prism' : null);
  const data = preset || hash === '#lab' ? null : decodeScenePayload(hash);
  loadInitial(data);
  if (preset) {
    loadPreset(preset);
    if (preset === 'concave-mirror') {
      const mirror = elements.find((el) => el.kind === 'concave-mirror');
      const source = elements.find((el) => el.kind === 'f-source');
      if (mirror && source) setMirrorObjectDistance(mirror, source, focalLength(mirror) / 2);
    }
    historyStack.clear();
  }
  if (moveFocus) must<HTMLElement>('stage-title').focus();
}

openRoute();
window.addEventListener('hashchange', () => openRoute(true));
window.addEventListener('pageshow', (event) => {
  if (event.persisted && !home.hidden) renderHomeQuestions(must<HTMLElement>('question-list'));
});
applyView();

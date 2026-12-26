/** F 像轮廓的屏幕正视预览；侧视光屏命中仍由追迹结果单独显示。 */
import type { OpticalElement } from '../engine/elements.js';
import { F_SOURCE_EDGES, F_SOURCE_POINTS, isSpherical, dirToWorld, localToWorld, worldToLocal } from '../engine/elements.js';
import { computeFImage, imageDistance, isImagingElement, focalLength, objectDistance, screenAlignedWithLens, SCREEN_TOLERANCE, F_FOCUS_SPREAD } from '../engine/image.js';
import type { FImageResult, FScreenReading } from '../engine/image.js';
import type { Vec2 } from '../engine/vector.js';
import type { TraceResult } from '../engine/trace.js';

const NS = 'http://www.w3.org/2000/svg';

function svgNode(tag: string, attrs: Record<string, string>): SVGElement {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

const PANEL_W = 220;
const PANEL_H = 150;
const PADDING = 18;

function drawScreen(svg: SVGSVGElement): void {
  const cy = String(PANEL_H / 2);
  svg.style.display = '';
  svg.replaceChildren(
    svgNode('rect', {
      x: '10', y: '10', width: String(PANEL_W - 20), height: String(PANEL_H - 20),
      rx: '2', class: 'sv-screen',
    }),
    svgNode('line', {
      x1: '12', y1: cy, x2: String(PANEL_W - 12), y2: cy, class: 'sv-axis',
    }),
  );
}

function contourPath(points: Vec2[]): string {
  return F_SOURCE_EDGES.map(([a, b]) =>
    `M ${points[a].x.toFixed(1)} ${points[a].y.toFixed(1)} L ${points[b].x.toFixed(1)} ${points[b].y.toFixed(1)}`
  ).join(' ');
}

function renderPrismProjection(
  svg: SVGSVGElement,
  infoEl: HTMLElement,
  elements: OpticalElement[],
  source: OpticalElement | undefined,
  hitsBySource: TraceResult['screenHitsBySource'],
): void {
  const prism = elements.find((element) => element.kind === 'prism');
  const screens = elements.filter((element) => element.kind === 'screen');
  svg.replaceChildren();
  svg.style.display = 'none';
  if (!prism || !source || !screens.length) {
    infoEl.innerHTML = '<p class="hint">添加 F 光源、直角棱镜和光屏后显示投影。</p>';
    return;
  }
  const width = Math.max(...F_SOURCE_POINTS.map((point) => point.x));
  const heightScale = source.params.height / 4;
  for (const screen of screens) {
    const hits = hitsBySource.get(screen.id)?.get(source.id) ?? [];
    const arrivals = F_SOURCE_POINTS.map(() => [] as number[]);
    for (const hit of hits) {
      if (hit.tirPrismId === prism.id && hit.fPoint !== undefined) {
        arrivals[hit.fPoint].push(-worldToLocal(screen, hit.point).y);
      }
    }
    if (arrivals.some((group) => group.length === 0)) continue;
    const fit = Math.min(
      (PANEL_W - 2 * PADDING) / screen.params.W,
      (PANEL_H - 2 * PADDING) / (width * heightScale),
    );
    // 二维追迹给出沿屏方向的坐标，垂直于画布的坐标沿用 F 的横笔宽度。
    const points = arrivals.map((group, i) => ({
      x: PANEL_W / 2 + group.reduce((sum, x) => sum + x, 0) / group.length * fit,
      y: PANEL_H / 2 + (F_SOURCE_POINTS[i].x - width / 2) * heightScale * fit,
    }));
    drawScreen(svg);
    svg.appendChild(svgNode('path', { d: contourPath(points), fill: 'none', class: 'sv-f sv-captured sv-prism-projection' }));
    infoEl.innerHTML = '<strong class="sv-desc">横向 F · 屏上投影</strong>' +
      '<span class="sv-note">棱镜改变平行光的传播方向。正视轮廓的横向位置取自光屏上的光斑。</span>';
    return;
  }
  infoEl.innerHTML = '<p class="hint">光屏还未收到完整的 F 投影。把光屏移到棱镜出射光路上，并检查是否有遮挡。</p>';
}

function focusHint(
  elements: OpticalElement[],
  lens: OpticalElement,
  image: FImageResult,
  reading: FScreenReading | null,
): { blurred: boolean; text: string } {
  if (!reading) return { blurred: false, text: '添加光屏来接收实像。' };
  const { screen, brightness } = reading;
  if (!brightness) {
    return { blurred: false, text: elements.some((el) => el.kind === 'blocker')
      ? '光屏未收到成像光线。试着移开遮光板。' : '请将光屏移到出射光路上，并避开入射光。' };
  }
  if (!screenAlignedWithLens(screen, lens)) {
    return { blurred: false, text: '请先将光屏转到垂直于主光轴。' };
  }

  // 沿光屏法线对焦，转换到工作台坐标后再指示方向。
  const center = worldToLocal(screen, localToWorld(lens, image.imageCenter));
  if (Math.abs(center.x) <= SCREEN_TOLERANCE && (reading.spread <= F_FOCUS_SPREAD || Math.abs(center.x) < 1e-6)) {
    return { blurred: false, text: '像面已对齐，请检查光屏覆盖范围和遮挡情况。' };
  }
  const move = dirToWorld(screen, { x: center.x, y: 0 });
  const horizontal = Math.abs(move.x) > 0.1 * Math.abs(center.x) ? (move.x > 0 ? '右' : '左') : '';
  const vertical = Math.abs(move.y) > 0.1 * Math.abs(center.x) ? (move.y > 0 ? '上' : '下') : '';
  return { blurred: true, text: `将光屏向${horizontal}${vertical}移动，像会变清晰。` };
}

export function renderScreenView(
  svg: SVGSVGElement,
  infoEl: HTMLElement,
  toggleBtn: HTMLButtonElement,
  elements: OpticalElement[],
  reading: FScreenReading | null,
  trace: TraceResult,
  warning: string,
  prismProjection: boolean,
): void {
  const data: FImageResult = computeFImage(elements);
  const lens = elements.find((el) => isImagingElement(el.kind));
  const fSource = elements.find((el) => el.kind === 'f-source');

  const mirror = lens && isSpherical(lens.kind);
  const toggleMirror = lens?.kind === 'convex-mirror' ? '切换为凹面镜' : '切换为凸面镜';
  const convex = lens?.kind === 'convex-lens' || lens?.kind === 'plano-convex';
  toggleBtn.disabled = !lens;
  toggleBtn.hidden = prismProjection && !lens;
  toggleBtn.textContent = mirror ? toggleMirror : !lens ? '切换凸/凹透镜' : convex ? '切换为凹透镜' : '切换为凸透镜';
  if (prismProjection && !lens) {
    renderPrismProjection(svg, infoEl, elements, fSource, trace.screenHitsBySource);
    return;
  }
  const transmission = trace.transmission.brightness;
  const brightness = reading?.brightness ?? transmission;
  const meter = reading || transmission < 1
    ? `<div class="sv-light"><span>相对亮度</span><meter min="0" max="1" value="${brightness}" aria-label="相对亮度"></meter><b>${Math.round(brightness * 100)}%</b></div>` : '';
  if (warning) {
    svg.replaceChildren();
    svg.style.display = 'none';
    infoEl.innerHTML = `<strong>${warning}</strong>${meter}<span class="hint">移开遮光板或检查光屏位置，再观察光路。</span>`;
    return;
  }
  if (!data.visible || !lens || !fSource) {
    svg.style.display = 'none';
    const u = lens && fSource ? -worldToLocal(lens, fSource.position).x : null;
    const f = lens ? focalLength(lens) : 0;
    infoEl.innerHTML = u !== null && Math.abs(u - f) < 1e-6
      ? '<p class="hint">F 光源位于焦点：出射光平行，像在无穷远，光屏无法接到像。等大倒立实像应放在 u = v = 2f。</p>'
      : !fSource && !lens
      ? '<p class="hint">添加 F 光源和透镜或球面镜后显示成像。</p>'
      : !fSource ? '<p class="hint">添加 F 光源后显示成像预览。</p>'
      : lens ? '<p class="hint">请将 F 光源放在元件的入射侧。</p>'
      : '<p class="hint">添加透镜或球面镜后显示成像预览。</p>';
    return;
  }

  const captured = !!reading?.outline;
  const hint = data.real && !captured
    ? mirror && !reading ? { blurred: false, text: '镜前实像可用光屏承接，放置时应避开入射光。' }
    : focusHint(elements, lens, data, reading) : null;
  const state = mirror && !reading ? (data.real ? 'sv-mirror-real' : 'sv-mirror-virtual') : captured ? 'sv-captured' : hint?.blurred ? 'sv-blurred' : 'sv-theoretical';

  // 计算像点包围盒，缩放适配面板
  let maxY = 0, maxX = 0;
  for (const pt of data.imagePoints) {
    maxY = Math.max(maxY, Math.abs(pt.y));
    maxX = Math.max(maxX, Math.abs(pt.x));
  }
  const halfH = PANEL_H / 2 - PADDING;
  const halfW = PANEL_W / 2 - PADDING;
  const fit = Math.min(
    maxY > 0.01 ? halfH / maxY : 10,
    maxX > 0.01 ? halfW / maxX : 10,
    mirror ? 31 : 13,
  );

  const cx = PANEL_W / 2 - (mirror ? maxX * fit / 2 : 0);
  const cy = PANEL_H / 2;
  const px = data.imagePoints.map((pt) => ({
    x: cx + pt.x * fit,
    y: cy - pt.y * fit,
  }));

  drawScreen(svg);
  const contour = svgNode('g', { class: 'sv-contour' });
  contour.style.opacity = String(brightness);
  if (reading) {
    const blur = Math.min(7, reading.spread * fit);
    contour.style.filter = `blur(${blur.toFixed(3)}px)`;
  }
  svg.appendChild(contour);
  contour.appendChild(svgNode('path', {
    d: contourPath(px), fill: 'none',
    class: `sv-f ${state}`,
  }));

  // 像点标记
  if (!mirror) for (const pt of px) {
    contour.appendChild(svgNode('circle', {
      cx: pt.x.toFixed(1), cy: pt.y.toFixed(1), r: '2',
      class: `sv-dot ${state}`,
    }));
  }

  // 信息文字
  const m = data.magnification;
  const sizeText = m > 1 + 1e-6 ? '放大' : m < 1 - 1e-6 ? '缩小' : '等大';
  const dirText = data.inverted ? '倒立' : '正立';
  const statusText = captured ? '屏上实像清晰' : hint?.blurred ? '有模糊的实像' : '';
  const f = mirror ? focalLength(lens) : Math.abs(focalLength(lens));
  const u = objectDistance(lens, fSource.position);
  const v = imageDistance(focalLength(lens), u);
  const defocus = reading && data.real && v !== null
    ? Math.abs(worldToLocal(lens, reading.screen.position).x - data.imageCenter.x)
    : null;
  const measurements = `<div class="sv-measures">
      <span>焦距 f <b>${f.toFixed(1)} cm</b></span>
      <span>物距 u <b>${u.toFixed(1)} cm</b></span>
      <span>像距 v <b>${v === null ? '∞' : `${(mirror ? v : Math.abs(v)).toFixed(1)} cm`}</b></span>
    </div>`;
  const blurReading = reading && !captured && reading.brightness > 0 && defocus !== null
    ? `<span class="sv-spread">离焦 ${defocus.toFixed(1)} cm · 光斑 RMS ${reading.spread.toFixed(2)} cm</span>`
    : '';
  infoEl.innerHTML =
    `<div class="sv-properties"><strong>${dirText}</strong><strong>${sizeText}</strong><strong>${data.real ? '实像' : '虚像'}</strong></div>` +
    `<span class="sv-mag">放大率 ${m.toFixed(2)}×</span>` +
    measurements +
    meter +
    (statusText ? `<strong class="sv-desc ${state}">${statusText}</strong>` : '') +
    blurReading +
    (captured ? '' : `<span class="sv-note">${hint?.text ?? '虚像无法用光屏接收。'}</span>`);
}

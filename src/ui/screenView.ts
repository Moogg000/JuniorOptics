/** F 像轮廓的屏幕正视预览；侧视光屏命中仍由追迹结果单独显示。 */
import type { OpticalElement, ElementKind } from '../engine/elements.js';
import { F_SOURCE_EDGES, worldToLocal } from '../engine/elements.js';
import { computeFImage } from '../engine/image.js';
import type { FImageResult } from '../engine/image.js';

const NS = 'http://www.w3.org/2000/svg';

function isLensKind(kind: ElementKind): boolean {
  return kind === 'convex-lens' || kind === 'concave-lens'
    || kind === 'plano-convex' || kind === 'plano-concave';
}

function svgNode(tag: string, attrs: Record<string, string>): SVGElement {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

const PANEL_W = 220;
const PANEL_H = 150;
const PADDING = 18;

export function renderScreenView(
  svg: SVGSVGElement,
  infoEl: HTMLElement,
  toggleBtn: HTMLButtonElement,
  elements: OpticalElement[],
  captured: boolean,
): void {
  const data: FImageResult = computeFImage(elements);

  if (!data.visible) {
    svg.style.display = 'none';
    const hasF = elements.some((e) => e.kind === 'f-source');
    const hasLens = elements.some((e) => isLensKind(e.kind));
    const lens = elements.find((e) => isLensKind(e.kind));
    const fSource = elements.find((e) => e.kind === 'f-source');
    const u = lens && fSource ? -worldToLocal(lens, fSource.position).x : null;
    const f = lens ? Math.abs(lens.params.f ?? 10) : 0;
    infoEl.innerHTML = u !== null && Math.abs(u - f) < 1e-6
      ? '<p class="hint">F 光源位于焦点：出射光平行，像在无穷远，光屏无法接到像。等大倒立实像应放在 u = v = 2f。</p>'
      : !hasF && !hasLens
      ? '<p class="hint">添加 F 光源和透镜后显示屏上成像。</p>'
      : !hasF ? '<p class="hint">添加 F 光源后显示成像预览。</p>'
      : '<p class="hint">添加透镜后显示成像预览。</p>';
    toggleBtn.disabled = !hasLens;
    toggleBtn.textContent = '切换凸/凹透镜';
    return;
  }

  svg.style.display = '';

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
    6,
  );

  const cx = PANEL_W / 2;
  const cy = PANEL_H / 2;
  const px = data.imagePoints.map((pt) => ({
    x: cx + pt.x * fit,
    y: cy - pt.y * fit,
  }));

  // 清空并重绘
  while (svg.firstChild) svg.removeChild(svg.firstChild);
  svg.appendChild(svgNode('rect', {
    x: '10', y: '10', width: String(PANEL_W - 20), height: String(PANEL_H - 20),
    rx: '2', class: 'sv-screen',
  }));
  svg.appendChild(svgNode('line', {
    x1: '12', y1: String(cy), x2: String(PANEL_W - 12), y2: String(cy),
    class: 'sv-axis',
  }));

  // F 轮廓
  let d = '';
  for (const [a, b] of F_SOURCE_EDGES) {
    d += `M ${px[a].x.toFixed(1)} ${px[a].y.toFixed(1)} L ${px[b].x.toFixed(1)} ${px[b].y.toFixed(1)} `;
  }
  svg.appendChild(svgNode('path', {
    d, fill: 'none',
    class: `sv-f ${captured ? 'sv-captured' : 'sv-theoretical'}`,
  }));

  // 像点标记
  for (const pt of px) {
    svg.appendChild(svgNode('circle', {
      cx: pt.x.toFixed(1), cy: pt.y.toFixed(1), r: '2',
      class: `sv-dot ${captured ? 'sv-captured' : 'sv-theoretical'}`,
    }));
  }

  // 信息文字
  const m = data.magnification;
  const sizeText = m > 1.02 ? '放大' : m < 0.98 ? '缩小' : '等大';
  const dirText = data.inverted ? '倒立' : '正立';
  const statusText = captured
    ? '屏上实像（五条独立光线均命中）'
    : data.real ? '理论实像（当前光屏未捕获）' : '理论虚像（光屏不可接收）';
  infoEl.innerHTML =
    `<span class="sv-desc">${statusText}</span>` +
    `<span class="sv-mag">${dirText}、${sizeText} · m = ${m.toFixed(2)}×</span>` +
    '<small class="sv-note">此处为屏幕正视预览。光屏完整接收实像时，工作台会显示 F 轮廓。</small>';

  // 切换按钮
  toggleBtn.disabled = false;
  const lens = elements.find((e) => isLensKind(e.kind))!;
  const lensKind = lens.kind;
  const isConvex = lensKind === 'convex-lens' || lensKind === 'plano-convex';
  toggleBtn.textContent = isConvex ? '切换为凹透镜' : '切换为凸透镜';
}

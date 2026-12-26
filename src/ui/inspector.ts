/** 右侧参数面板 + 计算过程 */
import katex from 'katex';
import 'katex/dist/katex.min.css';
import type { ElementKind, OpticalElement, ParamMeta } from '../engine/elements.js';
import {
  ELEMENT_DEFS, SOURCE_DEFS, F_APERTURE_SAMPLES, elementLabel, emitRays, refractionReading, prismDeviation,
  maxLensAperture, isSample,
} from '../engine/elements.js';
import type { BoundaryReading } from '../engine/elements.js';
import type { ImageMarker } from '../engine/image.js';
import type { ScreenRayHit } from '../engine/ray.js';
import {
  isLens, objectDistance, imageDistance, lensImageDescription,
} from '../engine/image.js';

function paramMeta(kind: ElementKind): Record<string, ParamMeta> {
  if (kind === 'point-source' || kind === 'fan-source' || kind === 'parallel-source' || kind === 'f-source') return SOURCE_DEFS[kind].params;
  return ELEMENT_DEFS[kind].params;
}

export function renderInspector(
  container: HTMLElement,
  el: OpticalElement,
  onParam: (key: string, value: number) => void,
  onRotation: (deg: number) => void,
  onDelete: () => void,
  onParamStart?: (key: string) => void,
  onParamEnd?: (key: string) => void,
  onRotationStart?: () => void,
  onRotationEnd?: () => void,
): void {
  const meta = paramMeta(el.kind);
  const sliders = Object.entries(el.params).map(([key, val]) => {
    const m = meta[key];
    if (!m) return '';
    if (key === 'wavelength') {
      return `<label class="slider"><span>波长</span>
        <select data-key="__wavelength-mode" aria-label="光源波长模式">
          <option value="white">白光</option><option value="mono">单色光</option>
        </select>
        <input type="range" data-key="wavelength" min="380" max="780" step="1" value="${val >= 380 ? val : 550}" ${val > 0 ? '' : 'disabled'} />
        <em>${val > 0 ? `${val} nm` : '白光'}</em></label>`;
    }
    const max = key === 'D' && isLens(el.kind) ? Math.min(m.max, maxLensAperture(el.params.f ?? 10)) : m.max;
    return `<label class="slider"><span>${m.label}</span>
      <input type="range" data-key="${key}" min="${m.min}" max="${max}" step="${m.step}" value="${Math.min(val, max)}" />
      <em>${val}</em></label>`;
  }).join('');

  const deg = (el.rotation * 180) / Math.PI;
  container.innerHTML = `
    <h3>${elementLabel(el.kind)}</h3>
    ${sliders || '<p class="hint">该元件暂无参数</p>'}
    <label class="slider"><span>旋转角度 (°)</span>
      <input type="range" data-key="__rotation" min="-180" max="180" step="1" value="${deg.toFixed(0)}" />
      <em>${deg.toFixed(0)}°</em></label>
    <button id="delete-el" class="danger">删除元件</button>
    <p class="hint">提示：拖拽元件靠近主光轴会自动吸附。</p>
  `;

  container.querySelectorAll('input[type=range]').forEach((input) => {
    const elInput = input as HTMLInputElement;
    elInput.addEventListener('input', () => {
      const key = elInput.dataset.key;
      if (!key) return;
      // 只在数值真正变化时开始记录，避免撤销快捷键产生空快照。
      if (key === '__rotation') onRotationStart?.();
      else onParamStart?.(key);
      const val = Number(elInput.value);
      if (key === 'f' && isLens(el.kind)) {
        const aperture = container.querySelector<HTMLInputElement>('input[data-key="D"]');
        const maxD = Math.min(meta.D?.max ?? 12, maxLensAperture(val));
        if (aperture) {
          aperture.max = String(maxD);
          const apertureValue = aperture.parentElement?.querySelector('em');
          if (apertureValue) apertureValue.textContent = aperture.value;
        }
      }
      const em = elInput.parentElement?.querySelector('em');
      if (em) em.textContent = key === '__rotation' ? `${val}°` : key === 'wavelength' ? `${val} nm` : String(val);
      if (key === '__rotation') onRotation(val);
      else onParam(key, val);
    });
    elInput.addEventListener('change', () => {
      const key = elInput.dataset.key;
      if (key === '__rotation') onRotationEnd?.();
      else if (key) onParamEnd?.(key);
    });
    elInput.addEventListener('blur', () => {
      const key = elInput.dataset.key;
      if (key === '__rotation') onRotationEnd?.();
      else if (key) onParamEnd?.(key);
    });
  });

  const wavelengthMode = container.querySelector<HTMLSelectElement>('[data-key="__wavelength-mode"]');
  const wavelengthRange = container.querySelector<HTMLInputElement>('input[data-key="wavelength"]');
  if (wavelengthMode && wavelengthRange) {
    wavelengthMode.value = (el.params.wavelength ?? 0) > 0 ? 'mono' : 'white';
    wavelengthMode.addEventListener('change', () => {
      const white = wavelengthMode.value === 'white';
      const wavelength = white
        ? 0
        : (el.params.wavelength ?? 0) >= 380 ? el.params.wavelength! : 550;
      onParamStart?.('wavelength');
      onParam('wavelength', wavelength);
      onParamEnd?.('wavelength');
      wavelengthRange.disabled = white;
      wavelengthRange.value = String(wavelength || 550);
      const value = wavelengthRange.parentElement?.querySelector('em');
      if (value) value.textContent = white ? '白光' : `${wavelength} nm`;
    });
  }

  container.querySelector('#delete-el')?.addEventListener('click', onDelete);
}

/* ---------- 介质读数辅助 ---------- */
function deviationRange(el: OpticalElement, sources: OpticalElement[]): { red: number; violet: number } | null {
  const reds: number[] = [];
  const violets: number[] = [];
  for (const s of sources) {
    for (const ray of emitRays(s)) {
      const d = prismDeviation(el, ray);
      if (d === null) continue;
      if (ray.wavelength >= 600) reds.push(d);
      if (ray.wavelength <= 470) violets.push(d);
    }
  }
  if (reds.length === 0 || violets.length === 0) return null;
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return { red: mean(reds), violet: mean(violets) };
}
/* ---------- 计算过程 ---------- */
function fmt(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return Math.abs(n) < 1e-6 ? '0' : n.toFixed(2);
}

/** 输出待 KaTeX 渲染的行间公式。 */
function math(tex: string): string {
  return `<div class="formula" data-tex="${tex}"></div>`;
}

function renderMath(container: HTMLElement): void {
  container.querySelectorAll<HTMLElement>('[data-tex]').forEach((node) => {
    katex.render(node.dataset.tex ?? '', node, { displayMode: true, throwOnError: false });
  });
}

export function buildCalcHtml(el: OpticalElement, elements: OpticalElement[], images: ImageMarker[], screenHits?: Map<string, ScreenRayHit[]>, boundary?: BoundaryReading): string {
  const p = el.params;
  // 点光源与扇形光源都从一点发光，成像计算一视同仁（与 computeImages 保持一致）
  const pointSource = elements.find((e) => e.kind === 'point-source' || e.kind === 'fan-source' || e.kind === 'f-source');
  const parallel = elements.find((e) => e.kind === 'parallel-source');
  const marker = images.find((m) => m.elementId === el.id);
  const sources = elements.filter((e) => e.kind === 'point-source' || e.kind === 'fan-source' || e.kind === 'parallel-source' || e.kind === 'f-source');

  if (isLens(el.kind)) {
    const f = p.f ?? 10;
    if (pointSource) {
      const u = objectDistance(el, pointSource.position);
      if (u <= 1e-6) {
        return `<div>物距 u = ${fmt(u)} cm</div>
          <div class="conclusion">${lensImageDescription(f, u)}</div>`;
      }
      if (u > 1e-6) {
        const v = imageDistance(f, u);
        const desc = lensImageDescription(f, u);
        const vText = v === null ? `${math('v \\to \\infty')}（不成像）` : math(`${fmt(1 / f - 1 / u)} = \\frac{1}{v} \\Rightarrow v = ${fmt(v)}\\,\\mathrm{cm}`);
        return `${math('\\frac{1}{u} + \\frac{1}{v} = \\frac{1}{f}')}
          <div>物距 u = ${fmt(u)} cm，焦距 f = ${fmt(f)} cm</div>
          ${math(`\\frac{1}{${fmt(u)}} + \\frac{1}{v} = \\frac{1}{${fmt(f)}}`)}
          <div>${vText}</div>
          ${v !== null && v < 0 ? `<div>（虚像：像在透镜同侧，距离 ${fmt(Math.abs(v))} cm）</div>` : ''}
          ${v !== null ? math(`|m| = \\left|\\frac{v}{u}\\right| = ${fmt(Math.abs(v / u))}`) : ''}
          <div class="conclusion">成像性质：${desc}（${marker ? marker.label : v !== null && v > 0 ? '实像' : '虚像'}）</div>`;
      }
    }
    if (parallel) {
      return `<div class="formula">平行光经透镜会聚于焦点</div>
        <div>焦距 f = ${fmt(f)} cm</div>
        <div class="conclusion">${math(`v = f = ${fmt(f)}\\,\\mathrm{cm}`)}（实像/焦点）</div>`;
    }
    return `${math('\\frac{1}{u} + \\frac{1}{v} = \\frac{1}{f}')}<div>焦距 f = ${fmt(f)} cm</div><p class="hint">添加点光源、扇形光源或平行光后显示成像计算。</p>`;
  }

  if (el.kind === 'plane-mirror') {
    if (pointSource) {
      const u = objectDistance(el, pointSource.position);
      return `${math('\\theta_r = \\theta_i')}
        <div>像与物关于镜面对称</div>
        ${math(`d_{\\mathrm{object}} = d_{\\mathrm{image}} = ${fmt(Math.abs(u))}\\,\\mathrm{cm}`)}
        <div class="conclusion">正立、等大的虚像</div>`;
    }
    return `${math('\\theta_r = \\theta_i')}<div class="conclusion">像与物关于镜面对称，等大虚像</div>`;
  }

  if (el.kind === 'concave-mirror' || el.kind === 'convex-mirror') {
    const f = p.R / 2;
    const u = pointSource ? objectDistance(el, pointSource.position) : 0;
    const v = imageDistance(f, u);
    const result = u <= 1e-6 ? '把光源放到镜面前方。' : v === null ? '反射光平行，像在无穷远。'
      : `${lensImageDescription(f, u)}，位于镜${v > 0 ? '前' : '后'} ${fmt(Math.abs(v))} cm。`;
    return `<div>近轴成像 · 焦距 ${fmt(f)} cm</div>
      ${u > 1e-6 ? `<div>物距 ${fmt(u)} cm</div>` : ''}
      <div class="conclusion">${result}</div>
      <details class="extend"><summary>拓展 · 球面镜成像公式</summary>
      ${math(`f = \\frac{R}{2} = ${fmt(f)}\\,\\mathrm{cm}`)}
      ${math('\\frac1u + \\frac1v = \\frac1f')}
      ${v !== null ? math(`v=${fmt(v)}\\,\\mathrm{cm},\\quad m=${fmt(-v/u)}`) : ''}
      <p class="hint">镜前像距为正，镜后为负。凹面镜焦距为正，凸面镜为负。</p></details>`;
  }

  if (isSample(el.kind) || (el.kind === 'prism' && boundary &&
    (pointSource?.kind === 'point-source' || pointSource?.kind === 'f-source'))) {
    const n = el.kind === 'prism' ? boundary!.index.toFixed(4) : fmt(p.n);
    const exit = boundary?.inside ?? el.kind === 'semicircle';
    const name = el.kind === 'water-tank' ? (p.n === 1.33 ? '水' : '液体') : '玻璃';
    const heading = `<div class="medium-line">${exit ? name + ' → 空气' : '空气 → ' + name} <b>n = ${n}</b></div>`;
    if (!boundary) return heading + '<p class="hint">请让光束照到观测面。</p>';
    const { incident, refracted, ratio, critical } = boundary;
    const angles = `<div class="angle-pair"><span>入射角 i<b>${fmt(incident)}°</b></span>
      <span>折射角 γ<b>${refracted === null ? '—' : fmt(refracted) + '°'}</b></span></div>`;
    const law = math('n_1\\sin i = n_2\\sin\\gamma');
    if (critical !== null) {
      const state = refracted === null ? 'i > C，发生全反射，没有折射光。'
        : refracted === 90 ? 'i = C，折射角恰为 90°。虚线表示沿界面的极限方向。'
        : 'i < C，存在反射光和折射光。';
      const turn = el.kind === 'prism' && refracted === null
        ? `<div>反射光相对入射方向转过 ${fmt(180-2*incident)}°。</div>` : '';
      return heading + angles + law + math(`C=\\arcsin\\frac{1}{${n}}\\approx ${fmt(critical)}^\\circ`) +
        `<div class="conclusion">${state}</div>${turn}<p class="hint">非偏振光在此界面的反射率约为 ${(boundary.reflectance*100).toFixed(1)}%。</p>`;
    }
    const ratioFormula = math('\\frac{\\sin i}{\\sin\\gamma}=n');
    const evaluation = ratio === null ? '<div class="conclusion">垂直入射时不偏折，0/0 无定义。请改用斜射测量。</div>'
      : math(`\\frac{\\sin ${fmt(incident)}^\\circ}{\\sin ${fmt(refracted!)}^\\circ}\\approx ${ratio.toFixed(3)}`) +
        `<div class="conclusion">${p.n === 1 ? '两侧折射率相同，光线不偏折。' : '折射光靠近法线。改变入射角，正弦比保持不变。'}</div>`;
    const plate = el.kind === 'glass-block' ? refractionReading(el, {
      origin: { x: boundary.point.x - boundary.incoming.x, y: boundary.point.y - boundary.incoming.y },
      dir: boundary.incoming, rayId: 'reading', wavelength: 550, intensity: 1, depth: 0,
    }) : null;
    return heading + angles + law + '<div class="hint">取空气折射率为 1，整理得</div>' + ratioFormula + evaluation +
      (plate?.lateralShift != null ? `<p class="hint">出射光与入射光平行，侧移 ${fmt(plate.lateralShift)} cm。</p>` : '');
  }

  if (el.kind === 'prism') {
    const devs = deviationRange(el, sources);
    let html = `<div class="formula">白光通过三棱镜发生色散</div>
      <div>顶角 A = ${fmt(p.A ?? 60)}°，高度 ${fmt(p.H ?? 6)} cm</div>`;
    if (devs) {
      html += `${math(`\\delta_{\\mathrm{red}} \\approx ${fmt(devs.red)}^\\circ,\\quad \\delta_{\\mathrm{violet}} \\approx ${fmt(devs.violet)}^\\circ`)}
        <div class="conclusion">紫光偏折最大，红光偏折最小</div>`;
    } else {
      html += '<p class="hint">移动光源，让光线射入三棱镜后显示偏向角。</p>';
    }
    return html;
  }

  if (el.kind === 'point-source') {
    const w = p.wavelength ?? 0;
    return `<div>点光源：只有一条射线（方向由旋转决定）</div>
      <div>波长：${w > 0 ? `${fmt(w)} nm（单色光）` : '白光'}</div>`;
  }

  if (el.kind === 'fan-source') {
    const w = p.wavelength ?? 0;
    return `<div>扇形光源：从一点发出的一组光线</div>
      <div>波长：${w > 0 ? `${fmt(w)} nm（单色光）` : '白光（分解为多色光）'}</div>
      <div>光线数：${fmt(p.rays ?? 16)}，张角：${fmt(p.angle ?? 40)}°</div>`;
  }

  if (el.kind === 'parallel-source') {
    const w = p.wavelength ?? 0;
    return `<div>波长：${w > 0 ? `${fmt(w)} nm（单色光）` : '白光'}</div>
      <div>光线数：${fmt(p.rays ?? 7)}，间距 ${fmt(p.spacing ?? 1.5)} cm，方向 ${fmt((p.angle ?? 0) + (el.rotation * 180) / Math.PI)}°</div>`;
  }

  if (el.kind === 'f-source') {
    const w = p.wavelength ?? 0;
    return `<div>F 光源有 5 个物点。每个物点向透镜或球面镜口径内的 ${F_APERTURE_SAMPLES} 个位置发光，观察出射光或其反向延长线的交点。</div>
      <div>波长：${w > 0 ? `${fmt(w)} nm（单色光）` : '白光（多个代表波长）'}</div>
      <div>高度：${fmt(p.height ?? 4)} cm</div>`;
  }

  if (el.kind === 'blocker') {
    return `<div>遮光板长 ${fmt(p.L ?? 4)} cm。光线遇到遮光板后停止传播。</div>`;
  }
  if (el.kind === 'screen') {
    const hits = screenHits?.get(el.id) ?? [];
    let html = `<div>光屏宽度 ${fmt(p.W ?? 10)} cm</div>`;
    if (hits.length > 0) {
      const cx = hits.reduce((sum, hit) => sum + hit.point.x, 0) / hits.length;
      const cy = hits.reduce((sum, hit) => sum + hit.point.y, 0) / hits.length;
      const rayCount = new Set(hits.map((hit) => hit.rayId)).size;
      html += `<div>接收到 ${rayCount} 条独立几何光线（${hits.length} 个波长命中）</div><div class="conclusion">像的位置约 (${fmt(cx)}, ${fmt(cy)}) cm</div>`;
    } else {
      html += '<p class="hint">移动光屏承接实像，命中点会高亮。</p>';
    }
    return html;
  }

  return '';
}

export function renderCalc(container: HTMLElement, el: OpticalElement | null, elements: OpticalElement[], images: ImageMarker[], screenHits?: Map<string, ScreenRayHit[]>, boundary?: BoundaryReading): void {
  if (!el) {
    container.innerHTML = '<p class="hint">选中工作台中的元件，查看计算过程。</p>';
    return;
  }
  container.innerHTML = `<h3>${elementLabel(el.kind)} · 计算过程</h3>${buildCalcHtml(el, elements, images, screenHits, boundary)}`;
  renderMath(container);
}

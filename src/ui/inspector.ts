/** 右侧参数面板 + 计算过程 */
import type { ElementKind, OpticalElement, ParamMeta } from '../engine/elements.js';
import {
  ELEMENT_DEFS, SOURCE_DEFS, elementLabel, emitRays, refractionReading, prismDeviation,
} from '../engine/elements.js';
import type { RefractionReading } from '../engine/elements.js';
import type { ImageMarker } from '../engine/image.js';
import type { Vec2 } from '../engine/vector.js';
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
): void {
  const meta = paramMeta(el.kind);
  const sliders = Object.entries(el.params).map(([key, val]) => {
    const m = meta[key];
    if (!m) return '';
    return `<label class="slider"><span>${m.label}</span>
      <input type="range" data-key="${key}" min="${m.min}" max="${m.max}" step="${m.step}" value="${val}" />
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
      const val = Number(elInput.value);
      const em = elInput.parentElement?.querySelector('em');
      if (em) em.textContent = key === '__rotation' ? `${val}°` : String(val);
      if (key === '__rotation') onRotation(val);
      else onParam(key, val);
    });
  });

  container.querySelector('#delete-el')?.addEventListener('click', onDelete);
}

/* ---------- 介质读数辅助 ---------- */
function firstReading(el: OpticalElement, sources: OpticalElement[]): RefractionReading | null {
  let fallback: RefractionReading | null = null;
  for (const s of sources) {
    for (const ray of emitRays(s)) {
      const reading = refractionReading(el, ray);
      if (!reading || !Number.isFinite(reading.refracted)) continue;
      // 优先展示能穿出介质的读数，未穿出的作为兜底
      if (reading.exit !== null) return reading;
      fallback ??= reading;
    }
  }
  return fallback;
}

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

export function buildCalcHtml(el: OpticalElement, elements: OpticalElement[], images: ImageMarker[], screenHits?: Map<string, Vec2[]>): string {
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
      if (u > 1e-6) {
        const v = imageDistance(f, u);
        const desc = lensImageDescription(f, u);
        const vText = v === null ? 'v → ∞（不成像）' : `${fmt(1 / f - 1 / u)} = ${fmt(1 / (v))} → v = ${fmt(v)} cm`;
        return `<div class="formula">1/u + 1/v = 1/f</div>
          <div>物距 u = ${fmt(u)} cm，焦距 f = ${fmt(f)} cm</div>
          <div>1/${fmt(u)} + 1/v = 1/${fmt(f)}</div>
          <div>${vText}</div>
          ${v !== null && v < 0 ? `<div>（虚像：像在透镜同侧，距离 ${fmt(Math.abs(v))} cm）</div>` : ''}
          ${v !== null ? `<div>放大率 |m| = |v/u| = ${fmt(Math.abs(v / u))}</div>` : ''}
          <div class="conclusion">成像性质：${desc}（${marker ? marker.label : v !== null && v > 0 ? '实像' : '虚像'}）</div>`;
      }
    }
    if (parallel) {
      return `<div class="formula">平行光经透镜会聚于焦点</div>
        <div>焦距 f = ${fmt(f)} cm</div>
        <div class="conclusion">像距 v = f = ${fmt(f)} cm（实像/焦点）</div>`;
    }
    return `<div class="formula">1/u + 1/v = 1/f</div><div>焦距 f = ${fmt(f)} cm</div><p class="hint">添加点光源、扇形光源或平行光后显示成像计算。</p>`;
  }

  if (el.kind === 'plane-mirror') {
    if (pointSource) {
      const u = objectDistance(el, pointSource.position);
      return `<div class="formula">反射角 = 入射角</div>
        <div>像与物关于镜面对称</div>
        <div>物距 = 像距 = ${fmt(Math.abs(u))} cm</div>
        <div class="conclusion">正立、等大的虚像</div>`;
    }
    return `<div class="formula">反射角 = 入射角</div><div class="conclusion">像与物关于镜面对称，等大虚像</div>`;
  }

  if (el.kind === 'concave-mirror' || el.kind === 'convex-mirror') {
    const R = p.R ?? 20;
    const f = R / 2;
    let extend = `<div class="formula">f = R/2 = ${fmt(R)}/2 = ${fmt(f)} cm</div>`;
    if (pointSource) {
      const u = objectDistance(el, pointSource.position);
      if (u > 1e-6) {
        const v = imageDistance(f, u);
        extend += `<div>物距 u = ${fmt(u)} cm</div>
          <div>1/${fmt(u)} + 1/v = 1/${fmt(f)}</div>
          <div class="conclusion">${v !== null && v > 0 ? '实像' : '虚像'}${v !== null ? `，像距 v = ${fmt(v)} cm` : ''}</div>`;
      }
    }
    return `<div class="formula">反射角 = 入射角</div>
      <details class="extend"><summary>拓展：球面镜成像公式（选学）</summary>${extend}</details>`;
  }

  if (el.kind === 'glass-block') {
    const reading = firstReading(el, sources);
    let html = `<div class="formula">光从空气进入玻璃：折射角 &lt; 入射角</div>
      <div>折射率 n = ${fmt(p.n ?? 1.5)}，厚度 ${fmt(p.t ?? 4)} cm</div>`;
    if (reading) {
      html += `<div>入射角 θ₁ = ${fmt(reading.incident)}°，折射角 θ₂ = ${fmt(reading.refracted)}°</div>`;
      if (reading.exit === null) {
        html += '<div class="conclusion">光线没有穿出玻璃（在界面上被反射）</div>';
      } else {
        html += `<div>出射角 θ₃ = ${fmt(reading.exit)}°</div>
          <div class="conclusion">出射光与入射光平行，侧移 ${fmt(reading.lateralShift ?? 0)} cm</div>`;
      }
    } else {
      html += '<p class="hint">移动光源，让光线射入玻璃砖后显示角度与侧移。</p>';
    }
    return html;
  }

  if (el.kind === 'prism') {
    const devs = deviationRange(el, sources);
    let html = `<div class="formula">白光通过三棱镜发生色散</div>
      <div>顶角 A = ${fmt(p.A ?? 60)}°，高度 ${fmt(p.H ?? 6)} cm</div>`;
    if (devs) {
      html += `<div>偏向角：红光约 ${fmt(devs.red)}°，紫光约 ${fmt(devs.violet)}°</div>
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
      <div>光线数：${fmt(p.rays ?? 7)}，间距 ${fmt(p.spacing ?? 1.5)} cm</div>`;
  }

  if (el.kind === 'f-source') {
    const w = p.wavelength ?? 0;
    return `<div>F 光源：从 5 个关键顶点各发 1 条光线，用于研究像的方向和大小。</div>
      <div>波长：${w > 0 ? `${fmt(w)} nm（单色光）` : '默认绿色 (550 nm)'}</div>
      <div>高度：${fmt(p.height ?? 4)} cm</div>`;
  }

  if (el.kind === 'screen') {
    const hits = screenHits?.get(el.id) ?? [];
    let html = `<div>光屏宽度 ${fmt(p.W ?? 10)} cm</div>`;
    if (hits.length > 0) {
      const cx = hits.reduce((a, b) => a + b.x, 0) / hits.length;
      const cy = hits.reduce((a, b) => a + b.y, 0) / hits.length;
      html += `<div>接收到 ${hits.length} 条光线</div><div class="conclusion">像的位置约 (${fmt(cx)}, ${fmt(cy)}) cm</div>`;
    } else {
      html += '<p class="hint">移动光屏承接实像，命中点会高亮。</p>';
    }
    return html;
  }

  return '';
}

export function renderCalc(container: HTMLElement, el: OpticalElement | null, elements: OpticalElement[], images: ImageMarker[], screenHits?: Map<string, Vec2[]>): void {
  if (!el) {
    container.innerHTML = '<p class="hint">选中工作台中的元件，查看计算过程。</p>';
    return;
  }
  container.innerHTML = `<h3>${elementLabel(el.kind)} · 计算过程</h3>${buildCalcHtml(el, elements, images, screenHits)}`;
}

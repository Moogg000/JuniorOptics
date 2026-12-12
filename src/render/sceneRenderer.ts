/** 场景渲染：网格、光路、像点、光屏命中 */
import type { Vec2 } from '../engine/vector.js';
import type { Segment } from '../engine/ray.js';
import type { ImageMarker } from '../engine/image.js';
import type { OpticalElement } from '../engine/elements.js';
import { wavelengthToColor } from '../engine/dispersion.js';

const NS = 'http://www.w3.org/2000/svg';

export const SCALE = 20;      // px / cm
export const VIEW_W = 800;
export const VIEW_H = 600;
export const CX = VIEW_W / 2;
export const CY = VIEW_H / 2;

export function toPx(p: Vec2): { x: number; y: number } {
  return { x: CX + p.x * SCALE, y: CY - p.y * SCALE };
}

function node(tag: string, attrs: Record<string, string>): SVGElement {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

export function drawGrid(
  g: SVGGElement,
  x0 = 0,
  y0 = 0,
  x1 = VIEW_W,
  y1 = VIEW_H,
): void {
  clearGroup(g);
  // 按 cm 对齐画线，覆盖任意缩放 / 平移后的视野
  const cx0 = Math.ceil((x0 - CX) / SCALE);
  const cx1 = Math.floor((x1 - CX) / SCALE);
  for (let cm = cx0; cm <= cx1; cm++) {
    const x = CX + cm * SCALE;
    const major = cm % 5 === 0;
    g.appendChild(node('line', {
      x1: String(x), y1: String(y0), x2: String(x), y2: String(y1),
      class: major ? 'grid major' : 'grid',
    }));
  }
  const cy0 = Math.ceil((CY - y1) / SCALE);
  const cy1 = Math.floor((CY - y0) / SCALE);
  for (let cm = cy0; cm <= cy1; cm++) {
    const y = CY - cm * SCALE;
    const major = cm % 5 === 0;
    g.appendChild(node('line', {
      x1: String(x0), y1: String(y), x2: String(x1), y2: String(y),
      class: major ? 'grid major' : 'grid',
    }));
  }
  // 坐标刻度（每 5 cm）
  for (let cm = cx0; cm <= cx1; cm++) {
    if (cm === 0 || cm % 5 !== 0) continue;
    const x = CX + cm * SCALE;
    const t = node('text', { x: String(x + 2), y: String(CY + 12), class: 'axis-tick' }) as SVGTextElement;
    t.textContent = String(cm);
    g.appendChild(t);
  }
  for (let cm = cy0; cm <= cy1; cm++) {
    if (cm === 0 || cm % 5 !== 0) continue;
    const y = CY - cm * SCALE;
    const t = node('text', { x: String(CX + 4), y: String(y + 10), class: 'axis-tick' }) as SVGTextElement;
    t.textContent = String(cm);
    g.appendChild(t);
  }
}

export function clearGroup(g: SVGGElement): void {
  while (g.firstChild) g.removeChild(g.firstChild);
}

const rayNodes: SVGLineElement[] = [];

/**
 * 绘制光线。按索引复用已有的 line 节点、只更新属性，
 * 这样 CSS transition 才能作用于端点与颜色，拖动元件时光路更平滑。
 */
export function drawSegments(g: SVGGElement, segments: Segment[]): void {
  for (let i = 0; i < segments.length; i++) {
    let line = rayNodes[i];
    if (!line || !line.isConnected) {
      line = node('line', { class: 'ray' }) as SVGLineElement;
      g.appendChild(line);
      rayNodes[i] = line;
    }
    const s = segments[i];
    const a = toPx(s.a);
    const b = toPx(s.b);
    line.setAttribute('x1', a.x.toFixed(2));
    line.setAttribute('y1', a.y.toFixed(2));
    line.setAttribute('x2', b.x.toFixed(2));
    line.setAttribute('y2', b.y.toFixed(2));
    line.setAttribute('stroke', wavelengthToColor(s.wavelength));
    line.setAttribute('stroke-width', '1.6');
    line.setAttribute('stroke-opacity', String(Math.max(0.25, Math.min(1, s.intensity))));
  }
  for (let i = segments.length; i < rayNodes.length; i++) rayNodes[i].remove();
  rayNodes.length = segments.length;
}

export function drawImages(g: SVGGElement, images: ImageMarker[]): void {
  clearGroup(g);
  for (const img of images) {
    const p = toPx(img.point);
    g.appendChild(node('circle', {
      cx: p.x.toFixed(2), cy: p.y.toFixed(2), r: '5',
      class: `image-marker ${img.type}`,
    }));
    const label = node('text', {
      x: (p.x + 8).toFixed(2), y: (p.y - 8).toFixed(2), class: 'image-label',
    });
    label.textContent = img.label;
    g.appendChild(label);
  }
}

/** 光屏命中点：若命中集中则高亮为实像 */
export function drawScreenHits(
  g: SVGGElement,
  hits: Map<string, Vec2[]>,
  elements: OpticalElement[],
): void {
  clearGroup(g);
  for (const [id, pts] of hits) {
    const el = elements.find((e) => e.id === id);
    if (!el) continue;
    for (const pt of pts) {
      const p = toPx(pt);
      g.appendChild(node('circle', {
        cx: p.x.toFixed(2), cy: p.y.toFixed(2), r: '2.5', class: 'screen-hit',
      }));
    }
    if (pts.length >= 3) {
      const c = node('circle', { class: 'screen-glow', r: '10' });
      // 命中质心
      const cx = pts.reduce((a, b) => a + b.x, 0) / pts.length;
      const cy = pts.reduce((a, b) => a + b.y, 0) / pts.length;
      const p = toPx({ x: cx, y: cy });
      c.setAttribute('cx', p.x.toFixed(2));
      c.setAttribute('cy', p.y.toFixed(2));
      g.appendChild(c);
    }
  }
}
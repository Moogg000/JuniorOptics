/** 场景渲染：网格、光路、像点、光屏命中 */
import type { Vec2 } from '../engine/vector.js';
import type { ScreenRayHit, Segment } from '../engine/ray.js';
import type { ImageMarker } from '../engine/image.js';
import type { OpticalElement } from '../engine/elements.js';
import { F_SOURCE_EDGES, screenHitStatistics } from '../engine/elements.js';
import { wavelengthToColor } from '../engine/dispersion.js';

const NS = 'http://www.w3.org/2000/svg';
const SCREEN_HIT_COINCIDENCE_TOLERANCE = 1e-4;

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
    // x=0 也作为普通网格绘制；不单独显示 y 轴，但不能留下空白列。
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

export function drawFImage(g: SVGGElement, points: Vec2[]): void {
  const pixels = points.map(toPx);
  const path = F_SOURCE_EDGES.map(([a, b]) =>
    `M ${pixels[a].x} ${pixels[a].y} L ${pixels[b].x} ${pixels[b].y}`,
  ).join(' ');
  g.appendChild(node('path', { d: path, class: 'screen-f-image' }));
}

/** 光屏命中点：若命中集中则高亮为实像 */
export function drawScreenHits(
  g: SVGGElement,
  hits: Map<string, ScreenRayHit[]>,
  elements: OpticalElement[],
): void {
  clearGroup(g);
  for (const [id, pts] of hits) {
    const el = elements.find((e) => e.id === id);
    if (!el) continue;
    const hitsByRayId = new Map<string, ScreenRayHit[]>();
    for (const hit of pts) {
      const rayHits = hitsByRayId.get(hit.rayId) ?? [];
      rayHits.push(hit);
      hitsByRayId.set(hit.rayId, rayHits);
    }
    for (const [rayId, rayHits] of hitsByRayId) {
      const positionGroups: ScreenRayHit[][] = [];
      for (const hit of rayHits) {
        const group = positionGroups.find((candidate) =>
          Math.hypot(
            candidate[0].point.x - hit.point.x,
            candidate[0].point.y - hit.point.y,
          ) <= SCREEN_HIT_COINCIDENCE_TOLERANCE);
        if (group) group.push(hit);
        else positionGroups.push([hit]);
      }

      for (const group of positionGroups) {
        const wavelengths = new Set(group.map((hit) => hit.wavelength));
        if (wavelengths.size > 1) {
          const point = group.reduce(
            (sum, hit) => ({ x: sum.x + hit.point.x / group.length, y: sum.y + hit.point.y / group.length }),
            { x: 0, y: 0 },
          );
          const p = toPx(point);
          g.appendChild(node('circle', {
            cx: p.x.toFixed(2), cy: p.y.toFixed(2), r: '2.5',
            class: 'screen-hit screen-hit-white',
            'data-ray-id': rayId,
            'data-wavelength': 'white',
            'data-white-light': 'true',
            'data-wavelengths': [...wavelengths].sort((a, b) => a - b).join(','),
            style: 'fill:rgb(255, 255, 255)',
          }));
          continue;
        }

        for (const hit of group) {
          const p = toPx(hit.point);
          g.appendChild(node('circle', {
            cx: p.x.toFixed(2), cy: p.y.toFixed(2), r: '2.5', class: 'screen-hit',
            'data-ray-id': rayId,
            'data-wavelength': String(hit.wavelength),
            style: `fill:${wavelengthToColor(hit.wavelength)}`,
          }));
        }
      }
    }
    const stats = screenHitStatistics(el, pts);
    if (stats.focused) {
      const c = node('circle', {
        class: 'screen-glow',
        r: String(Math.max(5, Math.min(12, 5 + stats.spread * 8))),
        'data-spread': stats.spread.toFixed(3),
      });
      const p = toPx(stats.centroid);
      c.setAttribute('cx', p.x.toFixed(2));
      c.setAttribute('cy', p.y.toFixed(2));
      g.appendChild(c);
    }
  }
}

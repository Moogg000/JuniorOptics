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
  const step = x1 - x0 > 5000 ? 10 : x1 - x0 > 2400 ? 5 : 1;
  const cx0 = Math.ceil((x0 - CX) / SCALE / step) * step;
  const cx1 = Math.floor((x1 - CX) / SCALE);
  for (let cm = cx0; cm <= cx1; cm += step) {
    // x=0 也作为普通网格绘制；不单独显示 y 轴，但不能留下空白列。
    const x = CX + cm * SCALE;
    const major = cm % (5 * step) === 0;
    g.appendChild(node('line', {
      x1: String(x), y1: String(y0), x2: String(x), y2: String(y1),
      class: major ? 'grid major' : 'grid',
    }));
  }
  const cy0 = Math.ceil((CY - y1) / SCALE / step) * step;
  const cy1 = Math.floor((CY - y0) / SCALE);
  for (let cm = cy0; cm <= cy1; cm += step) {
    const y = CY - cm * SCALE;
    const major = cm % (5 * step) === 0;
    g.appendChild(node('line', {
      x1: String(x0), y1: String(y), x2: String(x1), y2: String(y),
      class: major ? 'grid major' : 'grid',
    }));
  }
  // 主网格坐标刻度
  for (let cm = cx0; cm <= cx1; cm += step) {
    if (cm === 0 || cm % (5 * step) !== 0) continue;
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
  // 侧视图中重合的 F 光路只画一次，保留色散后分开的线段。
  const fPaths = new Map<string, number>();
  const visible: Segment[] = [];
  for (const segment of segments) {
    if (segment.fPoint !== undefined) {
      const { a, b } = segment;
      const key = [a.x, a.y, b.x, b.y].map((n) => n.toFixed(5)).join(',');
      const previous = fPaths.get(key);
      if (previous !== undefined) {
        if (visible[previous].wavelength && visible[previous].wavelength !== segment.wavelength) {
          visible[previous] = { ...segment, wavelength: 0 };
        }
        continue;
      }
      fPaths.set(key, visible.length);
    }
    visible.push(segment);
  }
  for (let i = 0; i < visible.length; i++) {
    let line = rayNodes[i];
    if (!line || !line.isConnected) {
      line = node('line', { class: 'ray' }) as SVGLineElement;
      g.appendChild(line);
      rayNodes[i] = line;
    }
    const s = visible[i];
    const a = toPx(s.a);
    const b = toPx(s.b);
    line.setAttribute('x1', a.x.toFixed(2));
    line.setAttribute('y1', a.y.toFixed(2));
    line.setAttribute('x2', b.x.toFixed(2));
    line.setAttribute('y2', b.y.toFixed(2));
    line.setAttribute('stroke', s.wavelength === 0 ? '#b76a22' : wavelengthToColor(s.wavelength));
    line.setAttribute('stroke-width', s.fPoint === undefined ? '1.6' : '1.2');
    line.setAttribute('stroke-opacity', String(s.fPoint === undefined ? Math.max(0.25, s.intensity) : 0.48 * s.intensity));
  }
  for (let i = visible.length; i < rayNodes.length; i++) rayNodes[i].remove();
  rayNodes.length = visible.length;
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

export function drawFImage(g: SVGGElement, points: Vec2[], brightness: number): void {
  const pixels = points.map(toPx);
  const path = F_SOURCE_EDGES.map(([a, b]) =>
    `M ${pixels[a].x.toFixed(2)} ${pixels[a].y.toFixed(2)} L ${pixels[b].x.toFixed(2)} ${pixels[b].y.toFixed(2)}`,
  ).join(' ');
  g.appendChild(node('path', { d: path, class: 'screen-f-image', opacity: String(brightness) }));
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
    const bundles = new Map<string, ScreenRayHit[]>();
    for (const hit of pts) {
      // 同一物点会聚的多条采样光线共用一个标记，离焦时仍按位置分别显示。
      const key = hit.fPoint === undefined ? hit.rayId : `${hit.sourceId}::F${hit.fPoint}`;
      const rayHits = bundles.get(key) ?? [];
      rayHits.push(hit);
      bundles.set(key, rayHits);
    }
    for (const rayHits of bundles.values()) {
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
        const { rayId, fPoint } = group[0];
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

        for (const hit of fPoint === undefined ? group : [group[0]]) {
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

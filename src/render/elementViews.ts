/** 元件的 SVG 图形（局部坐标，需外层再套 translate/rotate） */
import type { OpticalElement } from '../engine/elements.js';
import { F_SOURCE_POINTS } from '../engine/elements.js';

const NS = 'http://www.w3.org/2000/svg';

function node(tag: string, attrs: Record<string, string>): SVGElement {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

/** 球面镜弧线（顶点在原点，球心 (-R,0)） */
function mirrorArc(R: number, D: number, s: number): string {
  const r = Math.abs(R);
  D = Math.min(D, 2 * r);
  const half = D / 2;
  const N = 24;
  const pts: string[] = [];
  for (let i = 0; i <= N; i++) {
    const y = -half + (i / N) * D;
    const x = -R + Math.sign(R) * Math.sqrt(Math.max(0, r * r - y * y));
    pts.push(`${i === 0 ? 'M' : 'L'} ${(x * s).toFixed(2)} ${(-y * s).toFixed(2)}`);
  }
  return pts.join(' ');
}

/**
 * 透镜截面。焦距 |f| 越小 → 曲率越大 → 透镜越胖（半厚度 rx 越大），
 * 这样拖焦距滑块时能肉眼看到胖瘦变化。
 */
function lensPath(kind: string, D: number, f: number, s: number): string {
  const ry = (D / 2) * s;
  const absF = Math.max(1, Math.abs(f));
  const rxCm = Math.min(2.5, Math.max(0.35, (D * D) / (8 * absF)));
  const rx = rxCm * s;

  if (kind === 'convex-lens') {
    // 双凸：竖直方向占满口径 D（半径 ry = D/2），左右表面外凸、上下端收薄。
    // 二次贝塞尔拱高为控制点偏移的一半，控制点取 ±2rx 才能到达 ±rx。
    return `M 0 ${-ry} Q ${2 * rx} 0 0 ${ry} Q ${-2 * rx} 0 0 ${-ry} Z`;
  }
  if (kind === 'concave-lens') {
    // 双凹：上下为边缘直线，左右表面内凹
    const tx = Math.max(1, rx * 0.35);
    return `M ${-rx} ${-ry} L ${rx} ${-ry} Q ${tx} 0 ${rx} ${ry} L ${-rx} ${ry} Q ${-tx} 0 ${-rx} ${-ry} Z`;
  }
  if (kind === 'plano-convex') {
    // 左平面 + 右凸面
    return `M ${-rx} ${-ry} L ${-rx} ${ry} Q ${rx} 0 ${-rx} ${-ry} Z`;
  }
  // plano-concave：左平面 + 右凹面
  return `M ${-rx} ${-ry} L ${-rx} ${ry} Q ${rx * 0.15} 0 ${-rx} ${-ry} Z`;
}

export function createElementNode(el: OpticalElement, s: number): SVGGElement {
  const g = document.createElementNS(NS, 'g') as SVGGElement;
  g.setAttribute('class', `element element-${el.kind}`);
  g.setAttribute('data-id', el.id);
  const p = el.params;

  switch (el.kind) {
    case 'convex-lens':
    case 'concave-lens':
    case 'plano-convex':
    case 'plano-concave': {
      g.appendChild(node('path', { class: 'body', d: lensPath(el.kind, p.D ?? 6, p.f ?? 10, s) }));
      g.appendChild(node('circle', { class: 'handle', cx: '0', cy: '0', r: '2.5' }));
      break;
    }
    case 'plane-mirror': {
      const L = p.L ?? 8;
      g.appendChild(node('line', { class: 'body', x1: '0', y1: `${-(L / 2) * s}`, x2: '0', y2: `${(L / 2) * s}` }));
      // 镜背斜线（等距、更细）
      const step = 0.8 * s;
      for (let i = -3; i <= 3; i++) {
        const y = i * step;
        g.appendChild(node('line', { class: 'hatch', x1: '0', y1: `${y}`, x2: `${0.9 * s}`, y2: `${y + 0.9 * s}` }));
      }
      // 两端封头
      g.appendChild(node('circle', { class: 'cap', cx: '0', cy: `${-(L / 2) * s}`, r: '2' }));
      g.appendChild(node('circle', { class: 'cap', cx: '0', cy: `${(L / 2) * s}`, r: '2' }));
      break;
    }
    case 'concave-mirror':
    case 'convex-mirror': {
      const half = Math.min(p.D / 2, Math.abs(p.R));
      for (let y = -half; y <= half; y += 0.55) {
        const x = Math.sign(p.R) * Math.sqrt(p.R ** 2 - y ** 2) - p.R;
        g.appendChild(node('path', { class: 'hatch', d: `M ${x*s} ${-y*s} l 10 7` }));
      }
      const d = mirrorArc(p.R, p.D, s);
      g.appendChild(node('path', { class: 'mirror-hit', d, stroke: 'transparent', 'stroke-width': '16', fill: 'none' }));
      g.appendChild(node('path', { class: 'body mirror-body', d }));
      break;
    }
    case 'water-tank': {
      const x = p.t * s / 2, y = p.w * s / 2;
      g.appendChild(node('rect', { class: 'body liquid', x: String(-x), y: String(-y), width: String(2*x), height: String(2*y) }));
      g.appendChild(node('path', { class: 'tank-wall', d: `M ${-x} ${-y-18} V ${y} H ${x} V ${-y-18}` }));
      for (let k = 1; k < p.w; k++) {
        g.appendChild(node('path', { class: 'hatch', d: `M ${-x} ${y-k*s} h ${k % 5 ? 7 : 14}` }));
      }
      break;
    }
    case 'semicircle': {
      const r = p.radius * s;
      g.appendChild(node('path', { class: 'body', d: `M ${-r} 0 A ${r} ${r} 0 0 0 ${r} 0 Z` }));
      for (let k = -90; k <= 90; k += 2) {
        const angle = k * Math.PI / 180;
        const x = Math.sin(angle), y = Math.cos(angle), end = r - (k % 10 ? 5 : 12);
        g.appendChild(node('path', { class: 'degree-tick', d: `M ${r*x} ${r*y} L ${end*x} ${end*y}` }));
        if (k % 30 === 0 && Math.abs(k) < 90) {
          const label = node('text', { x: String((r + 17)*x), y: String((r + 17)*y + 4), class: 'degree-label' });
          label.textContent = Math.abs(k) + '°';
          g.appendChild(label);
        }
      }
      break;
    }
    case 'glass-block': {
      const t = p.t ?? 5, w = p.w ?? 12;
      const x = (-t / 2) * s, y = (-w / 2) * s;
      g.appendChild(node('rect', {
        class: 'body', x: `${x}`, y: `${y}`,
        width: `${t * s}`, height: `${w * s}`,
      }));
      // 玻璃质感：两条对角细线
      g.appendChild(node('line', { class: 'glass-sheen', x1: `${x + 3}`, y1: `${y + 3}`, x2: `${x + t * s * 0.5}`, y2: `${y + w * s - 3}` }));
      g.appendChild(node('line', { class: 'glass-sheen', x1: `${x + t * s * 0.5}`, y1: `${y + 3}`, x2: `${x + t * s - 3}`, y2: `${y + w * s * 0.55}` }));
      break;
    }
    case 'prism': {
      const A = p.A ?? 60, H = p.H ?? 6;
      const W = 2 * H * Math.tan((A / 2) * Math.PI / 180);
      g.appendChild(node('polygon', {
        class: 'body',
        points: `${(-W / 2) * s},${(H / 2) * s} ${(W / 2) * s},${(H / 2) * s} 0,${(-H / 2) * s}`,
      }));
      // 顶角高亮
      g.appendChild(node('path', {
        class: 'prism-apex',
        d: `M ${(-W / 2) * s + 4} ${(H / 2) * s - 4} L 0 ${(-H / 2) * s + 6} L ${(W / 2) * s - 4} ${(H / 2) * s - 4}`,
      }));
      break;
    }
    case 'blocker': {
      const height = (p.L ?? 4) * s;
      g.appendChild(node('rect', {
        class: 'body blocker-body', x: '-5', y: String(-height / 2),
        width: '10', height: String(height), rx: '2',
      }));
      for (let y = -height / 2 + 7; y < height / 2; y += 9) {
        g.appendChild(node('line', { class: 'hatch', x1: '-3', x2: '3', y1: String(y), y2: String(y - 4) }));
      }
      break;
    }
    case 'screen': {
      const W = p.W ?? 10;
      g.appendChild(node('line', {
        class: 'body screen-body', x1: '0', y1: `${-(W / 2) * s}`, x2: '0', y2: `${(W / 2) * s}`,
      }));
      // 屏面短刻度
      const ticks = 5;
      for (let i = 0; i <= ticks; i++) {
        const y = (-(W / 2) + (i / ticks) * W) * s;
        g.appendChild(node('line', { class: 'screen-tick', x1: '0', y1: `${y}`, x2: '4', y2: `${y}` }));
      }
      break;
    }
    case 'point-source': {
      g.appendChild(node('circle', { class: 'body source-body', cx: '0', cy: '0', r: `${0.55 * s}` }));
      break;
    }
    case 'fan-source': {
      const spread = (p.angle ?? 40) * Math.PI / 180;
      const n = Math.max(2, Math.round(p.rays ?? 16));
      const r = 2.0 * s;
      for (let i = 0; i < Math.min(n, 24); i++) {
        const t = i / (Math.min(n, 24) - 1);
        const a = (t - 0.5) * spread;
        g.appendChild(node('line', {
          class: 'ray-hint',
          x1: `${Math.cos(a) * 0.55 * s}`, y1: `${-Math.sin(a) * 0.55 * s}`,
          x2: `${Math.cos(a) * r}`, y2: `${-Math.sin(a) * r}`,
        }));
      }
      g.appendChild(node('circle', { class: 'body source-body', cx: '0', cy: '0', r: `${0.5 * s}` }));
      break;
    }
    case 'parallel-source': {
      const n = p.rays ?? 7;
      const spacing = p.spacing ?? 1.5;
      const theta = ((p.angle ?? 0) * Math.PI) / 180;
      for (let i = 0; i < n; i++) {
        const off = (i - (n - 1) / 2) * spacing;
        const cx = -Math.sin(theta) * off * s;
        const cy = -Math.cos(theta) * off * s;
        g.appendChild(node('line', {
          class: 'ray-hint',
          x1: `${cx - Math.cos(theta) * 1.5 * s}`, y1: `${cy + Math.sin(theta) * 1.5 * s}`,
          x2: `${cx + Math.cos(theta) * 1.5 * s}`, y2: `${cy - Math.sin(theta) * 1.5 * s}`,
        }));
      }
      // 光源体（短粗横条）
      g.appendChild(node('line', {
        class: 'source-bar',
        x1: `${-Math.sin(theta) * 1.2 * s}`, y1: `${-Math.cos(theta) * 1.2 * s}`,
        x2: `${Math.sin(theta) * 1.2 * s}`, y2: `${Math.cos(theta) * 1.2 * s}`,
      }));
      break;
    }
    case 'f-source': {
      const h = p.height ?? 4;
      const fs = h / 4;
      const pts = F_SOURCE_POINTS.map((pt) => ({
        x: pt.x * fs * s,
        y: -pt.y * fs * s,
      }));
      // F 轮廓：竖笔 + 上横笔 + 中横笔（SVG y 向下，所以取负）
      const d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`
        + ` L ${pts[1].x.toFixed(2)} ${pts[1].y.toFixed(2)}`
        + ` L ${pts[2].x.toFixed(2)} ${pts[2].y.toFixed(2)}`
        + ` M ${pts[3].x.toFixed(2)} ${pts[3].y.toFixed(2)}`
        + ` L ${pts[4].x.toFixed(2)} ${pts[4].y.toFixed(2)}`;
      g.appendChild(node('path', { class: 'body f-source-shape', d, fill: 'none' }));
      for (const pt of pts) {
        g.appendChild(node('circle', { class: 'f-source-dot', cx: pt.x.toFixed(2), cy: pt.y.toFixed(2), r: '2.2' }));
      }
      break;
    }
  }
  return g;
}

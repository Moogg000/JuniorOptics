/** 元件的 SVG 图形（局部坐标，需外层再套 translate/rotate） */
import type { OpticalElement } from '../engine/elements.js';

const NS = 'http://www.w3.org/2000/svg';

function node(tag: string, attrs: Record<string, string>): SVGElement {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

/** 球面镜弧线（顶点在原点，球心 (R,0)） */
function mirrorArc(R: number, D: number, s: number): string {
  const r = Math.abs(R);
  const half = D / 2;
  const N = 24;
  const pts: string[] = [];
  for (let i = 0; i <= N; i++) {
    const y = -half + (i / N) * D;
    const x = R - Math.sign(R) * Math.sqrt(Math.max(0, r * r - y * y));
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
    // 双凸：左右两个凸弧，闭合
    return `M ${-rx} 0 Q 0 ${-ry} ${rx} 0 Q 0 ${ry} ${-rx} 0 Z`;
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
      for (let i = -2; i <= 2; i++) {
        const y = (i * L / 5) * s;
        g.appendChild(node('line', { class: 'hatch', x1: '0', y1: `${y}`, x2: `${0.8 * s}`, y2: `${y + 0.8 * s}` }));
      }
      break;
    }
    case 'concave-mirror':
    case 'convex-mirror': {
      g.appendChild(node('path', { class: 'body', d: mirrorArc(p.R ?? 20, p.D ?? 8, s) }));
      break;
    }
    case 'glass-block': {
      const t = p.t ?? 5, w = p.w ?? 12;
      g.appendChild(node('rect', {
        class: 'body', x: `${(-t / 2) * s}`, y: `${(-w / 2) * s}`,
        width: `${t * s}`, height: `${w * s}`,
      }));
      break;
    }
    case 'prism': {
      const A = p.A ?? 60, H = p.H ?? 6;
      const W = 2 * H * Math.tan((A / 2) * Math.PI / 180);
      g.appendChild(node('polygon', {
        class: 'body',
        points: `${(-W / 2) * s},${(H / 2) * s} ${(W / 2) * s},${(H / 2) * s} 0,${(-H / 2) * s}`,
      }));
      break;
    }
    case 'screen': {
      const W = p.W ?? 10;
      g.appendChild(node('line', {
        class: 'body screen-body', x1: '0', y1: `${-(W / 2) * s}`, x2: '0', y2: `${(W / 2) * s}`,
      }));
      break;
    }
    case 'point-source': {
      const spread = (p.angle ?? 120) * Math.PI / 180;
      const n = 8;
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0.5 : i / (n - 1);
        const a = (t - 0.5) * spread;
        const r = 2.2 * s;
        g.appendChild(node('line', {
          class: 'ray-hint',
          x1: `${Math.cos(a) * 0.6 * s}`, y1: `${-Math.sin(a) * 0.6 * s}`,
          x2: `${Math.cos(a) * r}`, y2: `${-Math.sin(a) * r}`,
        }));
      }
      g.appendChild(node('circle', { class: 'body source-body', cx: '0', cy: '0', r: `${0.5 * s}` }));
      break;
    }
    case 'parallel-source': {
      const n = p.rays ?? 7;
      const spacing = p.spacing ?? 1.5;
      for (let i = 0; i < n; i++) {
        const off = (i - (n - 1) / 2) * spacing;
        const cx = Math.sin(el.rotation) * off * s;
        const cy = -Math.cos(el.rotation) * off * s;
        g.appendChild(node('line', {
          class: 'ray-hint',
          x1: `${cx - Math.cos(el.rotation) * 1.5 * s}`, y1: `${cy + Math.sin(el.rotation) * 1.5 * s}`,
          x2: `${cx + Math.cos(el.rotation) * 1.5 * s}`, y2: `${cy - Math.sin(el.rotation) * 1.5 * s}`,
        }));
      }
      break;
    }
  }
  return g;
}
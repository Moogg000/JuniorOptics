/** 像点计算与初中成像性质描述 */
import { OpticalElement, LensKind, worldToLocal, localToWorld } from './elements.js';
import { F_SOURCE_POINTS } from './elements.js';
import type { Vec2 } from './vector.js';

export interface ImageMarker {
  elementId: string;
  point: Vec2;
  type: 'real' | 'virtual';
  label: string;
}

const LENS_KINDS: LensKind[] = ['convex-lens', 'concave-lens', 'plano-convex', 'plano-concave'];

export function isLens(kind: string): kind is LensKind {
  return (LENS_KINDS as string[]).includes(kind);
}

/** 点光源到元件的物距（沿元件局部 -x 方向为正） */
export function objectDistance(el: OpticalElement, sourcePos: Vec2): number {
  const local = worldToLocal(el, sourcePos);
  return -local.x;
}

/** 元件轴上距光心 v 处的世界坐标（v>0 在局部 +x 侧） */
export function axialPoint(el: OpticalElement, v: number): Vec2 {
  return localToWorld(el, { x: v, y: 0 });
}

/** 凸透镜/球面镜像距：v = 1 / (1/f - 1/u) */
export function imageDistance(f: number, u: number): number | null {
  const denom = 1 / f - 1 / u;
  if (Math.abs(denom) < 1e-9) return null;
  return 1 / denom;
}

export function computeImages(elements: OpticalElement[]): ImageMarker[] {
  const markers: ImageMarker[] = [];
  const pointSource = elements.find((e) => e.kind === 'point-source' || e.kind === 'fan-source' || e.kind === 'f-source');

  for (const el of elements) {
    if (isLens(el.kind)) {
      const f = el.params.f ?? 10;
      if (pointSource) {
        const u = objectDistance(el, pointSource.position);
        if (u > 1e-6) {
          const v = imageDistance(f, u);
          if (v !== null && Number.isFinite(v)) {
            markers.push({
              elementId: el.id,
              point: axialPoint(el, v),
              type: v > 0 ? 'real' : 'virtual',
              label: v > 0 ? '实像' : '虚像',
            });
          }
        }
      } else {
        // 无点光源时，若有平行光则标焦点
        const hasParallel = elements.some((e) => e.kind === 'parallel-source');
        if (hasParallel && Math.abs(f) > 1e-6) {
          markers.push({ elementId: el.id, point: axialPoint(el, f), type: 'real', label: '焦点' });
        }
      }
    } else if (el.kind === 'plane-mirror' && pointSource) {
      const local = worldToLocal(el, pointSource.position);
      const img = localToWorld(el, { x: -local.x, y: local.y });
      markers.push({ elementId: el.id, point: img, type: 'virtual', label: '虚像' });
    } else if ((el.kind === 'concave-mirror' || el.kind === 'convex-mirror') && pointSource) {
      const R = el.params.R ?? 20;
      const f = R / 2;
      const u = objectDistance(el, pointSource.position);
      if (u > 1e-6) {
        const v = imageDistance(f, u);
        if (v !== null && Number.isFinite(v)) {
          markers.push({
            elementId: el.id,
            point: axialPoint(el, v),
            type: v > 0 ? 'real' : 'virtual',
            label: v > 0 ? '实像' : '虚像',
          });
        }
      }
    }
  }
  return markers;
}

/** 初中成像性质（凸透镜） */
export function lensImageDescription(f: number, u: number): string {
  if (f > 0) {
    const twoF = 2 * f;
    if (u > twoF) return '倒立、缩小的实像';
    if (Math.abs(u - twoF) < 1e-6) return '倒立、等大的实像';
    if (u > f) return '倒立、放大的实像';
    if (Math.abs(u - f) < 1e-6) return '不成像（成为平行光）';
    return '正立、放大的虚像';
  }
  return '正立、缩小的虚像';
}

/* ---------- F 光源成像计算（教学演示用） ---------- */

export interface FImageResult {
  visible: boolean;
  real: boolean;
  magnification: number;
  inverted: boolean;
  /** 像的 5 个关键点（局部坐标，cm，已含缩放和翻转） */
  imagePoints: Vec2[];
}

/**
 * 计算 F 光源经第一个透镜后的像。
 * 薄透镜放大率 m = -v/u；像点 = 原始 F 点 × (|m|, m)。
 */
export function computeFImage(elements: OpticalElement[]): FImageResult {
  const empty: FImageResult = {
    visible: false, real: false, magnification: 0, inverted: false, imagePoints: [],
  };
  const fSource = elements.find((e) => e.kind === 'f-source');
  const lens = elements.find((e) => isLens(e.kind));
  if (!fSource || !lens) return empty;

  const f = lens.params.f ?? 10;
  const u = objectDistance(lens, fSource.position);
  if (u <= 1e-6) return empty;
  const v = imageDistance(f, u);
  if (v === null || !Number.isFinite(v)) return empty;

  const m = -v / u;
  const h = fSource.params.height ?? 4;
  const fs = h / 4;

  return {
    visible: true,
    real: v > 0,
    magnification: Math.abs(m),
    inverted: m < 0,
    imagePoints: F_SOURCE_POINTS.map((pt) => ({
      x: pt.x * fs * Math.abs(m),
      y: pt.y * fs * m,
    })),
  };
}

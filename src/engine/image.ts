/** 像点计算与初中成像性质描述 */
import { OpticalElement, LensKind, worldToLocal, localToWorld } from './elements.js';
import { F_APERTURE_SAMPLES, F_SOURCE_POINTS, maxLensAperture } from './elements.js';
import { rotate } from './vector.js';
import type { Vec2 } from './vector.js';
import { REPRESENTATIVE_WAVELENGTHS } from './dispersion.js';
import type { ScreenRayHit } from './ray.js';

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
  if (!Number.isFinite(f) || !Number.isFinite(u) || Math.abs(f) <= 1e-6 || u <= 1e-6) return null;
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
        const sourceLocal = worldToLocal(el, pointSource.position);
        const u = -sourceLocal.x;
        if (u > 1e-6) {
          const v = imageDistance(f, u);
          if (v !== null && Number.isFinite(v)) {
            const m = -v / u;
            markers.push({
              elementId: el.id,
              point: localToWorld(el, { x: v, y: m * sourceLocal.y }),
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
      const sourceLocal = worldToLocal(el, pointSource.position);
      const u = -sourceLocal.x;
      if (u > 1e-6) {
        const v = imageDistance(f, u);
        if (v !== null && Number.isFinite(v)) {
          const m = -v / u;
          markers.push({
            elementId: el.id,
            point: localToWorld(el, { x: v, y: m * sourceLocal.y }),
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
  if (u < -1e-6) return '物体位于透镜右侧；当前不提供该方向成像结论';
  if (u <= 1e-6) return '物体位于透镜光心处；当前不提供该位置成像结论';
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
  /** 物体中心对应的像点（透镜局部坐标） */
  imageCenter: Vec2;
  /** 像的 5 个关键点（局部坐标，cm，已含缩放和翻转） */
  imagePoints: Vec2[];
}

/**
 * 计算 F 光源经第一个透镜后的像。
 * 薄透镜放大率 m = -v/u；像点 = 原始 F 点 × (|m|, m)。
 */
export function computeFImage(elements: OpticalElement[]): FImageResult {
  const empty: FImageResult = {
    visible: false, real: false, magnification: 0, inverted: false,
    imageCenter: { x: 0, y: 0 }, imagePoints: [],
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
  const imageCenter = { x: v, y: m * worldToLocal(lens, fSource.position).y };
  const relativeRotation = fSource.rotation - lens.rotation;
  const imagePoints = F_SOURCE_POINTS.map((pt) => {
    const offset = rotate({ x: pt.x * fs, y: pt.y * fs }, relativeRotation);
    return { x: offset.x * Math.abs(m), y: offset.y * m };
  });

  return {
    visible: true,
    real: v > 0,
    magnification: Math.abs(m),
    inverted: m < 0,
    imageCenter,
    imagePoints,
  };
}

export const SCREEN_TOLERANCE = 0.8; // cm
export const F_FOCUS_SPREAD = 0.06; // cm，同一物点允许的光斑标准差
type HitsBySource = Map<string, Map<string, ScreenRayHit[]>>;

export function screenAlignedWithLens(screen: OpticalElement, lens: OpticalElement): boolean {
  return Math.abs(Math.sin(screen.rotation - lens.rotation)) <= Math.sin((5 * Math.PI) / 180);
}

export interface FScreenReading {
  screen: OpticalElement;
  /** 同一物点的光斑标准差（cm），不把物点之间的距离算成模糊。 */
  spread: number;
  brightness: number;
  pointCounts: number[];
  outline: Vec2[] | null;
}

function expectedHeights(lens: OpticalElement, screen: OpticalElement, image: FImageResult): number[] {
  const center = worldToLocal(screen, localToWorld(lens, image.imageCenter));
  const projection = Math.cos(screen.rotation - lens.rotation);
  return image.imagePoints.map((pt) => center.y + pt.y * projection);
}

function fitsScreen(lens: OpticalElement, screen: OpticalElement, image: FImageResult, tolerance: number): boolean {
  const center = worldToLocal(screen, localToWorld(lens, image.imageCenter));
  return screenAlignedWithLens(screen, lens) && Math.abs(center.x) <= tolerance &&
    expectedHeights(lens, screen, image).every((y) => Math.abs(y) <= (screen.params.W ?? 10) / 2 + 1e-8);
}

export function fImageFitsScreen(elements: OpticalElement[], tolerance = SCREEN_TOLERANCE): boolean {
  const lens = elements.find((el) => isLens(el.kind));
  const image = computeFImage(elements);
  return !!lens && image.real && elements.some((screen) =>
    screen.kind === 'screen' && fitsScreen(lens, screen, image, tolerance));
}

/** 多块光屏时优先显示清晰的像，否则选择接收到光线最多的一块。 */
export function measureFScreen(
  elements: OpticalElement[],
  hits: HitsBySource,
  tolerance = SCREEN_TOLERANCE,
): FScreenReading | null {
  const lens = elements.find((el) => isLens(el.kind));
  const source = elements.find((el) => el.kind === 'f-source');
  const image = computeFImage(elements);
  if (!source || !lens || !image.real) return null;
  const wavelengths = source.params.wavelength > 0 ? 1 : REPRESENTATIVE_WAVELENGTHS.length;
  const aperture = Math.min(1, (lens.params.D ?? 6) / maxLensAperture(lens.params.f ?? 10));
  let best: FScreenReading | null = null;
  for (const screen of elements) {
    if (screen.kind !== 'screen') continue;
    const groups = F_SOURCE_POINTS.map(() => [] as ScreenRayHit[]);
    for (const hit of hits.get(screen.id)?.get(source.id) ?? []) {
      if (hit.lensId === lens.id && hit.fPoint !== undefined) groups[hit.fPoint]?.push(hit);
    }
    const pointCounts = groups.map((group) => new Set(group.map((hit) => hit.rayId)).size);
    const heights = groups.map((group) => group.map((hit) => worldToLocal(screen, hit.point).y));
    const means = heights.map((ys) => ys.reduce((sum, y) => sum + y, 0) / Math.max(1, ys.length));
    const count = groups.reduce((sum, group) => sum + group.length, 0);
    const variance = heights.reduce((sum, ys, i) =>
      sum + ys.reduce((total, y) => total + (y - means[i]) ** 2, 0), 0);
    const spread = Math.sqrt(variance / Math.max(1, count));
    const brightness = aperture * count / (groups.length * F_APERTURE_SAMPLES * wavelengths);
    const expected = expectedHeights(lens, screen, image);
    const sharp = fitsScreen(lens, screen, image, tolerance) && spread <= F_FOCUS_SPREAD &&
      pointCounts.every((n, i) => n >= 2 && Math.abs(means[i] - expected[i]) <= tolerance);
    const outline = sharp ? image.imagePoints.map((pt, i) =>
      localToWorld(screen, { x: pt.x * Math.cos(screen.rotation - lens.rotation), y: means[i] })) : null;
    const reading = { screen, spread, brightness, pointCounts, outline };
    if (sharp) return reading;
    if (!best || brightness > best.brightness) best = reading;
  }
  return best;
}

export function capturedFImagePoints(
  elements: OpticalElement[],
  hits: HitsBySource,
  tolerance = SCREEN_TOLERANCE,
): Vec2[] | null {
  return measureFScreen(elements, hits, tolerance)?.outline ?? null;
}

export function screenCapturesFImage(
  elements: OpticalElement[],
  hits: HitsBySource,
  tolerance = SCREEN_TOLERANCE,
): boolean {
  return capturedFImagePoints(elements, hits, tolerance) !== null;
}

/** 实验记录与工作台共用首个物体和透镜的成像判定。 */
export function screenCapturesImage(
  elements: OpticalElement[],
  lens: OpticalElement,
  source: OpticalElement,
  hitsBySource: HitsBySource,
): boolean {
  if (source.kind === 'f-source') return screenCapturesFImage(elements, hitsBySource);
  const [image] = computeImages([source, lens]);
  if (image?.type !== 'real') return false;
  // 点光源只发一条几何光线，扇形光源须有不同光线在像点相交。
  const required = source.kind === 'point-source' ? 1 : 2;
  return elements.some((screen) => {
    if (screen.kind !== 'screen') return false;
    const target = worldToLocal(screen, image.point);
    if (Math.abs(target.x) > SCREEN_TOLERANCE || Math.abs(target.y) > (screen.params.W ?? 10) / 2) return false;
    const hits = hitsBySource.get(screen.id)?.get(source.id) ?? [];
    const rays = new Set<string>();
    for (const hit of hits) {
      if (hit.lensId !== lens.id) continue;
      if (Math.abs(worldToLocal(screen, hit.point).y - target.y) <= SCREEN_TOLERANCE) rays.add(hit.rayId);
    }
    return rays.size >= required;
  });
}

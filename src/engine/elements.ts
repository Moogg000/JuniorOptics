/** 光学元件模型：几何、求交、光线行为、光源发射 */
import {
  Vec2, add, sub, scale, dot, length, normalize, rotate, perp,
} from './vector.js';
import { geometryRayId } from './ray.js';
import type { Ray, ScreenRayHit, Segment } from './ray.js';
import { refractiveIndex, REPRESENTATIVE_WAVELENGTHS } from './dispersion.js';

export type LensKind = 'convex-lens' | 'concave-lens' | 'plano-convex' | 'plano-concave';
export type MirrorKind = 'plane-mirror' | 'concave-mirror' | 'convex-mirror';
export type ElementKind =
  | LensKind | MirrorKind | 'glass-block' | 'water-tank' | 'semicircle' | 'prism'
  | 'point-source' | 'fan-source' | 'parallel-source' | 'f-source' | 'screen' | 'blocker';

export type ElementParams = Record<string, number>;
export const MAX_PARAXIAL_ANGLE_DEG = 10;
export const MAX_PARAXIAL_MARGINAL_ANGLE_DEG = 15;
export const MAX_PARAXIAL_MARGINAL_SLOPE = Math.tan((MAX_PARAXIAL_MARGINAL_ANGLE_DEG * Math.PI) / 180);

export function maxLensAperture(focalLength: number): number {
  const max = Math.min(12, Math.abs(focalLength) * MAX_PARAXIAL_MARGINAL_SLOPE * 2);
  return Math.max(1, Math.floor(max * 2) / 2);
}

export interface OpticalElement {
  id: string;
  kind: ElementKind;
  position: Vec2;
  rotation: number; // 弧度
  params: ElementParams;
}

export interface Hit {
  point: Vec2;
  normal: Vec2;      // 世界坐标，指向入射侧
  localPoint: Vec2;
  localNormal: Vec2;
  distance: number;
  element: OpticalElement;
}

export interface PropagationResult {
  boundary?: BoundaryReading;
  segments: Segment[];
  rays: Ray[];
  /** 命中的光屏点（用于实像高亮） */
  screenHits?: Vec2[];
}

export interface ScreenHitStatistics {
  uniqueCount: number;
  centroid: Vec2;
  spread: number;
  focused: boolean;
}

/** 把同一几何光线的多波长命中合并后，估计光屏上的光斑集中度。 */
export function screenHitStatistics(screen: OpticalElement, hits: ScreenRayHit[]): ScreenHitStatistics {
  const rayIds = new Set(hits.map((hit) => hit.rayId));
  const points = hits.map((hit) => hit.point);
  if (points.length === 0) {
    return { uniqueCount: 0, centroid: { ...screen.position }, spread: Infinity, focused: false };
  }
  const centroid = points.reduce(
    (sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length }),
    { x: 0, y: 0 },
  );
  const localYs = points.map((point) => worldToLocal(screen, point).y);
  const meanY = localYs.reduce((sum, y) => sum + y, 0) / localYs.length;
  const spread = Math.sqrt(localYs.reduce((sum, y) => sum + (y - meanY) ** 2, 0) / localYs.length);
  const range = Math.max(...localYs) - Math.min(...localYs);
  const tolerance = Math.max(0.15, Math.min(0.4, (screen.params.W ?? 10) * 0.04));
  return {
    uniqueCount: rayIds.size,
    centroid,
    spread,
    focused: rayIds.size >= 3 && spread <= tolerance && range <= tolerance * 2,
  };
}

/* ---------- F 光源形状 ---------- */
export const F_APERTURE_SAMPLES = 12;
/** F 形状的 5 个关键顶点（局部坐标，cm，y 向上，原点在 F 中心） */
export const F_SOURCE_POINTS: Vec2[] = [
  { x: 0, y: -2 },     // P0: 竖笔底端
  { x: 0, y: 2 },      // P1: 竖笔顶端
  { x: 2.4, y: 2 },    // P2: 上横笔右端
  { x: 0, y: 0.67 },   // P3: 中横笔起点
  { x: 1.6, y: 0.67 }, // P4: 中横笔右端
];

/** F 形状的连线（索引对，指向 F_SOURCE_POINTS） */
export const F_SOURCE_EDGES: Array<[number, number]> = [
  [0, 1], // 竖笔
  [1, 2], // 上横笔
  [3, 4], // 中横笔
];

/* ---------- 坐标转换 ---------- */
export const worldToLocal = (el: OpticalElement, p: Vec2): Vec2 =>
  rotate(sub(p, el.position), -el.rotation);
export const localToWorld = (el: OpticalElement, p: Vec2): Vec2 =>
  add(el.position, rotate(p, el.rotation));
export const dirToLocal = (el: OpticalElement, d: Vec2): Vec2 => rotate(d, -el.rotation);
export const dirToWorld = (el: OpticalElement, d: Vec2): Vec2 => rotate(d, el.rotation);

/* ---------- 光学基础 ---------- */
export function reflect(d: Vec2, n: Vec2): Vec2 {
  let nn = n;
  if (dot(d, nn) > 0) nn = scale(nn, -1);
  return normalize(sub(d, scale(nn, 2 * dot(d, nn))));
}

/** 斯涅尔折射；n 为界面法线（指向入射介质）。全反射返回 null */
export function refract(d: Vec2, n: Vec2, n1: number, n2: number): Vec2 | null {
  let nn = n;
  let cosi = -dot(d, nn);
  if (cosi < 0) { nn = scale(nn, -1); cosi = -dot(d, nn); }
  const eta = n1 / n2;
  const k = 1 - eta * eta * (1 - cosi * cosi);
  if (k < -1e-10) return null;
  return normalize(add(scale(d, eta), scale(nn, eta * cosi - Math.sqrt(Math.abs(k) < 1e-10 ? 0 : k))));
}

/* ---------- 多边形介质工具 ---------- */
export interface PolyHit { t: number; point: Vec2; normal: Vec2; }

/** 射线与多边形（逆时针顶点）求交，返回最近命中 */
export function rayPolygon(o: Vec2, d: Vec2, poly: Vec2[]): PolyHit | null {
  let best: PolyHit | null = null;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const e = sub(b, a);
    const elen = length(e);
    if (elen < 1e-12) continue;
    const n = normalize({ x: e.y, y: -e.x }); // 外法线
    const denom = dot(d, n);
    if (Math.abs(denom) < 1e-12) continue;
    const t = dot(sub(a, o), n) / denom;
    if (t <= 1e-9) continue;
    const p = add(o, scale(d, t));
    const along = dot(sub(p, a), normalize(e));
    if (along < -1e-9 || along > elen + 1e-9) continue;
    if (!best || t < best.t) best = { t, point: p, normal: n };
  }
  return best;
}

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) &&
        p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/* ---------- 各元件的局部几何 ---------- */
function rectPoly(t: number, w: number): Vec2[] {
  const hx = t / 2, hy = w / 2;
  return [
    { x: -hx, y: -hy }, { x: hx, y: -hy },
    { x: hx, y: hy }, { x: -hx, y: hy },
  ];
}

function prismPoly(A: number, H: number): Vec2[] {
  const W = 2 * H * Math.tan((A / 2) * Math.PI / 180);
  return [
    { x: -W / 2, y: -H / 2 },
    { x: W / 2, y: -H / 2 },
    { x: 0, y: H / 2 },
  ];
}

/** 薄透镜/平面镜/光屏共用：局部 x=0 的线段 */
function segmentHit(localO: Vec2, localD: Vec2, halfLen: number): { t: number; point: Vec2 } | null {
  if (Math.abs(localD.x) < 1e-12) return null;
  const t = -localO.x / localD.x;
  if (t <= 1e-9) return null;
  const p = add(localO, scale(localD, t));
  if (Math.abs(p.y) > halfLen) return null;
  return { t, point: p };
}

export function isSpherical(kind: string): kind is 'concave-mirror' | 'convex-mirror' {
  return kind === 'concave-mirror' || kind === 'convex-mirror';
}

export function isSample(kind: string): kind is 'glass-block' | 'water-tank' | 'semicircle' {
  return kind === 'glass-block' || kind === 'water-tank' || kind === 'semicircle';
}

/** 半圆砖的直径在 y=0，圆弧在下半平面。径向光线在弧面处不偏折。 */
function mediumIntersection(el: OpticalElement, o: Vec2, d: Vec2): PolyHit | null {
  if (el.kind !== 'semicircle') return rayPolygon(o, d, mediumPoly(el));
  const r = el.params.radius ?? 8;
  const t = -o.y / d.y;
  let best: PolyHit | null = null;
  if (Number.isFinite(t) && t > 1e-9 && Math.abs(o.x + t * d.x) <= r) {
    best = { t, point: { x: o.x + t * d.x, y: 0 }, normal: { x: 0, y: 1 } };
  }
  const b = dot(o, d);
  const disc = b * b - dot(o, o) + r * r;
  if (disc < 0) return best;
  for (const root of [-b - Math.sqrt(disc), -b + Math.sqrt(disc)]) {
    if (root <= 1e-9 || (best && root >= best.t)) continue;
    const point = add(o, scale(d, root));
    if (point.y < -1e-9) best = { t: root, point, normal: normalize(point) };
  }
  return best;
}

/* ---------- 求交 ---------- */
export function intersect(el: OpticalElement, ray: Ray): Hit | null {
  const localO = worldToLocal(el, ray.origin);
  const localD = dirToLocal(el, ray.dir);
  const p = el.params;

  if (el.kind === 'convex-lens' || el.kind === 'concave-lens' ||
      el.kind === 'plano-convex' || el.kind === 'plano-concave') {
    const half = (p.D ?? 6) / 2;
    const h = segmentHit(localO, localD, half);
    if (!h) return null;
    return {
      point: localToWorld(el, h.point),
      normal: dirToWorld(el, { x: 1, y: 0 }),
      localPoint: h.point,
      localNormal: { x: 1, y: 0 },
      distance: h.t,
      element: el,
    };
  }

  if (el.kind === 'plane-mirror' || el.kind === 'screen' || el.kind === 'blocker') {
    const half = (el.kind === 'screen' ? (p.W ?? 8) : (p.L ?? 8)) / 2;
    const h = segmentHit(localO, localD, half);
    if (!h) return null;
    return {
      point: localToWorld(el, h.point),
      normal: dirToWorld(el, { x: 1, y: 0 }),
      localPoint: h.point,
      localNormal: { x: 1, y: 0 },
      distance: h.t,
      element: el,
    };
  }

  if (el.kind === 'concave-mirror' || el.kind === 'convex-mirror') {
    const R = p.R ?? (el.kind === 'concave-mirror' ? 20 : -20);
    const half = (p.D ?? 8) / 2;
    const c: Vec2 = { x: -R, y: 0 };
    const oc = sub(localO, c);
    const b = dot(oc, localD);
    const cc = dot(oc, oc) - R * R;
    const disc = b * b - cc;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    const candidates = [-b - sq, -b + sq]
      .filter((t) => t > 1e-9)
      .map((t) => ({ t, pl: add(localO, scale(localD, t)) }))
      .filter(({ pl }) => Math.abs(pl.y) <= half && (pl.x + R) * R >= 0);
    for (const { t, pl } of candidates) {
      const nLocal = scale(normalize(sub(pl, c)), -Math.sign(R));
      if (dot(nLocal, localD) >= 0) continue;
      return {
        point: localToWorld(el, pl),
        normal: dirToWorld(el, nLocal),
        localPoint: pl,
        localNormal: nLocal,
        distance: t,
        element: el,
      };
    }
    return null;
  }

  if (isSample(el.kind) || el.kind === 'prism') {
    const h = mediumIntersection(el, localO, localD);
    if (!h) return null;
    return {
      point: localToWorld(el, h.point),
      normal: dirToWorld(el, h.normal),
      localPoint: h.point,
      localNormal: h.normal,
      distance: h.t,
      element: el,
    };
  }

  return null;
}

/* ---------- 光线行为 ---------- */
function seg(a: Vec2, b: Vec2, ray: Ray): Segment {
  return { a, b, guide: ray.guide, wavelength: ray.wavelength, intensity: ray.intensity, fPoint: ray.fPoint };
}

function nextRay(origin: Vec2, dir: Vec2, ray: Ray, lensId = ray.lensId): Ray {
  return {
    single: ray.single, guide: ray.guide,
    sourceId: ray.sourceId,
    fPoint: ray.fPoint,
    lensId,
    tirPrismId: ray.tirPrismId,
    rayId: ray.rayId,
    origin, dir, wavelength: ray.wavelength,
    intensity: ray.intensity * 0.995, depth: ray.depth + 1,
  };
}

const MEDIUM_BOUNDARY_EPS = 1e-5;

/** 将介质反射起点从几何边界偏移到指定一侧。 */
export function mediumBoundaryOrigin(point: Vec2, outwardNormal: Vec2, inside: boolean): Vec2 {
  return add(point, scale(outwardNormal, inside ? -MEDIUM_BOUNDARY_EPS : MEDIUM_BOUNDARY_EPS));
}

export function propagate(el: OpticalElement, ray: Ray, hit: Hit): PropagationResult {
  const localD = dirToLocal(el, ray.dir);
  const p = el.params;
  const entry = hit.point;
  const segments: Segment[] = [];
  const rays: Ray[] = [];

  // 薄透镜一阶传递：出射斜率 = 入射斜率 - y/f。
  // 使用斜率可避免把大偏折量直接近似成弧度。
  if (el.kind === 'convex-lens' || el.kind === 'concave-lens' ||
      el.kind === 'plano-convex' || el.kind === 'plano-concave') {
    const f = p.f ?? 10;
    const y = hit.localPoint.y;
    if (Math.abs(localD.x) < 1e-12 || Math.abs(f) < 1e-12) {
      segments.push(seg(ray.origin, entry, ray));
      rays.push(nextRay(entry, localD, ray));
      return { segments, rays };
    }
    const direction = Math.sign(localD.x);
    const slope = localD.y / localD.x - direction * y / f;
    const dLocal = normalize({ x: direction, y: direction * slope });
    segments.push(seg(ray.origin, entry, ray));
    rays.push(nextRay(entry, dirToWorld(el, dLocal), ray, el.id));
    return { segments, rays };
  }

  if (el.kind === 'blocker') {
    return { segments: [seg(ray.origin, entry, ray)], rays: [] };
  }

  // 平面镜
  if (el.kind === 'plane-mirror') {
    const dLocal = reflect(localD, hit.localNormal);
    segments.push(seg(ray.origin, entry, ray));
    rays.push(nextRay(entry, dirToWorld(el, dLocal), ray));
    return { segments, rays };
  }

  // 普通射线按球面法线作镜面反射。F 教学光束从镜弧交点指向近轴共轭像点。
  if (isSpherical(el.kind)) {
    let dLocal = reflect(localD, hit.localNormal);
    if (ray.fPoint !== undefined && ray.depth === 0) {
      const o = worldToLocal(el, ray.origin);
      const u = -o.x, f = p.R / 2;
      const {x, y} = hit.localPoint;
      // 将 (-v-x, -v*o.y/u-y) 同乘 (u-f)/f，避免在 u=f 处除零。
      dLocal = normalize({ x: -u - x * (u/f - 1), y: -o.y - y * (u/f - 1) });
    }
    segments.push(seg(ray.origin, entry, ray));
    rays.push(nextRay(entry, dirToWorld(el, dLocal), ray, el.id));
    return { segments, rays };
  }

  // 光屏：吸收
  if (el.kind === 'screen') {
    segments.push(seg(ray.origin, entry, ray));
    return { segments, rays, screenHits: [entry] };
  }

  // 每次只传播到一个界面，后续射线重新参与最近交点判定。
  if (isSample(el.kind) || el.kind === 'prism') {
    segments.push(seg(ray.origin, entry, ray));
    const boundary = readBoundary(el, ray, hit);
    if (el.kind === 'water-tank' && boundary.inside && hit.localNormal.y < -0.99) {
      return { segments, rays }; // 不透光的缸底
    }
    const { transmitted, reflected, inside, critical, refracted } = boundary;
    const grazing = critical !== null && refracted === 90;
    if (transmitted && !grazing) rays.push(nextRay(entry, transmitted, ray));
    // 单束实验在观测面保留一次部分反射，避免多次弱反射遮蔽主光路。
    const observe = ray.single && (el.kind === 'prism' ? inside && ray.depth === 1
      : el.kind === 'semicircle' ? boundary.diameter : ray.depth === 0);
    if (!transmitted || grazing || (observe && boundary.reflectance > 0)) {
      const start = mediumBoundaryOrigin(entry, hit.normal, inside);
      const bounce = nextRay(start, reflected, ray);
      if (el.kind === 'prism' && !transmitted) bounce.tirPrismId = el.id;
      bounce.single = false;
      bounce.intensity *= boundary.reflectance;
      rays.push(bounce);
      if (transmitted && !grazing) rays[0].intensity *= 1 - boundary.reflectance;
    }
    return { segments, rays, boundary };
  }

  return { segments, rays };
}

function mediumPoly(el: OpticalElement): Vec2[] {
  return el.kind === 'prism'
    ? prismPoly(el.params.A ?? 60, el.params.H ?? 6)
    : rectPoly(el.params.t ?? 5, el.params.w ?? 12);
}

export interface BoundaryReading {
  index: number;
  point: Vec2;
  normal: Vec2; // 指向入射侧
  incoming: Vec2;
  reflected: Vec2;
  transmitted: Vec2 | null;
  inside: boolean;
  diameter: boolean;
  incident: number;
  refracted: number | null;
  critical: number | null;
  reflectance: number;
  ratio: number | null;
}

function readBoundary(el: OpticalElement, ray: Ray, hit: Hit): BoundaryReading {
  const n = el.kind === 'prism' ? refractiveIndex(ray.wavelength) : (el.params.n ?? 1.5);
  const inside = dot(ray.dir, hit.normal) > 0;
  const normal = inside ? scale(hit.normal, -1) : hit.normal;
  const [n1, n2] = inside ? [n, 1] : [1, n];
  const incident = angleBetween(ray.dir, normal);
  const transmitted = refract(ray.dir, normal, n1, n2);
  const refracted = transmitted ? angleBetween(transmitted, normal) : null;
  const critical = n1 > n2 ? Math.asin(n2 / n1) * 180 / Math.PI : null;
  const a = Math.abs(dot(ray.dir, normal));
  const b = transmitted ? Math.abs(dot(transmitted, normal)) : 0;
  // 非偏振光的菲涅耳反射率。
  const power = (x: number, y: number) => ((x - y) / (x + y)) ** 2;
  const reflectance = n1 === n2 ? 0 : (power(n1 * a, n2 * b) + power(n2 * a, n1 * b)) / 2;
  const sin = (deg: number) => Math.sin(deg * Math.PI / 180);
  return {
    index: n, point: hit.point, incoming: ray.dir, normal, reflected: reflect(ray.dir, normal), transmitted, inside,
    diameter: el.kind === 'semicircle' && hit.localNormal.y === 1,
    incident, refracted, critical, reflectance,
    ratio: refracted !== null && refracted > 1e-6 && incident > 1e-6 ? sin(incident) / sin(refracted) : null,
  };
}

export interface RefractionReading {
  /** 入射角（度） */
  incident: number;
  /** 折射角（度） */
  refracted: number;
  /** 出射角（度），无出射光时为 null */
  exit: number | null;
  /** 侧移量（cm），仅平行板有意义 */
  lateralShift: number | null;
}

const angleBetween = (d: Vec2, n: Vec2): number => {
  const c = Math.min(1, Math.abs(dot(normalize(d), normalize(n))));
  if (c < 1e-12) return 90;
  if (1 - c < 1e-14) return 0;
  return (Math.acos(c) * 180) / Math.PI;
};

/** 光线与介质表面的交点（含局部/世界坐标） */
function mediumHit(el: OpticalElement, ray: Ray): { local: Vec2; world: Vec2; normal: Vec2; t: number } | null {
  const localO = worldToLocal(el, ray.origin);
  const localD = dirToLocal(el, ray.dir);
  const h = mediumIntersection(el, localO, localD);
  if (!h) return null;
  return {
    local: h.point,
    world: localToWorld(el, h.point),
    normal: dirToWorld(el, h.normal),
    t: h.t,
  };
}

/**
 * 读取光线穿过介质后的角度与侧移。
 * 侧移 = 出射光线相对入射方向的垂直偏移（cm）。
 */
export function refractionReading(el: OpticalElement, ray: Ray): RefractionReading | null {
  if (!isSample(el.kind) && el.kind !== 'prism') return null;
  const n2 = isSample(el.kind)
    ? (el.params.n ?? 1.5)
    : refractiveIndex(ray.wavelength);
  const entry = mediumHit(el, ray);
  if (!entry) return null;

  const localD = dirToLocal(el, ray.dir);
  if (dot(ray.dir, entry.normal) >= 0) return null;

  const dInLocal = refract(localD, dirToLocal(el, entry.normal), 1, n2);
  if (!dInLocal) return { incident: angleBetween(ray.dir, entry.normal), refracted: NaN, exit: null, lateralShift: null };

  const dInWorld = dirToWorld(el, dInLocal);
  const exit = mediumIntersection(el, entry.local, dInLocal);
  const refracted = angleBetween(dInWorld, entry.normal);
  if (!exit) {
    return { incident: angleBetween(ray.dir, entry.normal), refracted, exit: null, lateralShift: null };
  }
  const exitWorld = localToWorld(el, exit.point);
  const dOut = refract(dInLocal, exit.normal, n2, 1);
  const exitAngle = dOut ? angleBetween(dirToWorld(el, dOut), dirToWorld(el, exit.normal)) : null;

  let lateralShift: number | null = null;
  if (el.kind === 'glass-block' && dOut && dot(dOut, localD) > 1 - 1e-9) {
    // 出射光线与入射光线平行：侧移 = 两平行线间的垂直距离
    const dir = normalize(ray.dir);
    const nrm = perp(dir);
    lateralShift = Math.abs(dot(sub(exitWorld, entry.world), nrm));
  }

  return { incident: angleBetween(ray.dir, entry.normal), refracted, exit: exitAngle, lateralShift };
}

/**
 * 三棱镜偏向角：入射方向与最终出射方向的夹角（度）。
 * 返回 null 表示无有效出射光。
 */
export function prismDeviation(el: OpticalElement, ray: Ray): number | null {
  if (el.kind !== 'prism') return null;
  const n = refractiveIndex(ray.wavelength);
  const entry = mediumHit(el, ray);
  if (!entry) return null;

  const localD = dirToLocal(el, ray.dir);
  if (dot(ray.dir, entry.normal) >= 0) return null;

  const dInLocal = refract(localD, dirToLocal(el, entry.normal), 1, n);
  if (!dInLocal) return null;
  const exit = mediumIntersection(el, entry.local, dInLocal);
  if (!exit) return null;
  const dOut = refract(dInLocal, exit.normal, n, 1);
  if (!dOut) return null;

  const dOutWorld = dirToWorld(el, dOut);
  const cos = Math.max(-1, Math.min(1, dot(normalize(ray.dir), normalize(dOutWorld))));
  return (Math.acos(cos) * 180) / Math.PI;
}
/* ---------- 光源发射 ---------- */
export function emitRays(
  el: OpticalElement,
  emissionAngle = el.rotation,
  lens?: OpticalElement,
): Ray[] {
  const rays: Ray[] = [];
  const p = el.params;
  const white = !p.wavelength || p.wavelength <= 0;
  const wavelengths = white ? REPRESENTATIVE_WAVELENGTHS : [p.wavelength];
  const pushRay = (index: number, origin: Vec2, dir: Vec2, wavelength: number, fPoint?: number): void => {
    rays.push({
      single: el.kind === 'point-source',
      sourceId: el.id,
      fPoint,
      rayId: geometryRayId(el.id, index),
      origin,
      dir,
      wavelength,
      intensity: 1,
      depth: 0,
    });
  };

  if (el.kind === 'point-source') {
    // 点光源：只有一条射线，方向由旋转角决定
    const dir = { x: Math.cos(emissionAngle), y: Math.sin(emissionAngle) };
    for (const w of wavelengths) pushRay(0, { ...el.position }, dir, w);
    return rays;
  }

  if (el.kind === 'fan-source') {
    // 扇形光源：从一点发出的一组扇形光线
    const n = Math.max(2, Math.round(p.rays ?? 16));
    const spread = (Math.max(5, Math.min(20, p.angle ?? 20)) * Math.PI) / 180;
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1);
      const theta = el.rotation + (t - 0.5) * spread;
      const dir = { x: Math.cos(theta), y: Math.sin(theta) };
      for (const w of wavelengths) pushRay(i, { ...el.position }, dir, w);
    }
    return rays;
  }

  if (el.kind === 'parallel-source') {
    const n = Math.max(2, Math.round(p.rays ?? 7));
    const spacing = p.spacing ?? 1.5;
    const angle = Math.max(-MAX_PARAXIAL_ANGLE_DEG, Math.min(MAX_PARAXIAL_ANGLE_DEG, p.angle ?? 0));
    const theta = emissionAngle + (angle * Math.PI) / 180;
    const dir = { x: Math.cos(theta), y: Math.sin(theta) };
    const nrm = perp(dir);
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * spacing;
      const origin = add(el.position, scale(nrm, off));
      for (const w of wavelengths) pushRay(i, origin, dir, w);
    }
    return rays;
  }

  if (el.kind === 'f-source') {
    const fs = (p.height ?? 4) / 4;
    const dir = { x: Math.cos(emissionAngle), y: Math.sin(emissionAngle) };
    const center = lens && worldToLocal(lens, el.position);
    for (const [i, pt] of F_SOURCE_POINTS.entries()) {
      const offset = rotate(scale(pt, fs), el.rotation);
      if (!lens || !center || Math.abs(center.x) < 1e-6 || dot(sub(lens.position, el.position), dir) <= 0) {
        for (const w of wavelengths) pushRay(i, add(el.position, offset), dir, w, i);
        continue;
      }
      // 侧视光路中所有物点共用一个物平面，F 的横笔宽度只用于正视轮廓。
      const origin = localToWorld(lens, { x: center.x, y: center.y + dirToLocal(lens, offset).y });
      for (let j = 0; j < F_APERTURE_SAMPLES; j++) {
        let height = ((j + 0.5) / F_APERTURE_SAMPLES - 0.5) * (lens.params.D ?? 6);
        if (isSpherical(lens.kind)) {
          const half = Math.min(lens.params.D / 2, Math.abs(lens.params.R));
          height = Math.max(-half, Math.min(half, height));
          // 顶端物点保留一条平行光和一条过镜顶的光，供教材作图。
          if (i === 1 && j === 0) height = Math.max(-half, Math.min(half, worldToLocal(lens, origin).y));
          if (i === 1 && j === 1) height = 0;
          if (i === 1 && j === 0 && Math.abs(height) < 1e-8) height = half * 0.6;
        }
        const R = lens.params.R;
        const x = isSpherical(lens.kind) ? Math.sign(R) * Math.sqrt(Math.max(0,R*R-height*height)) - R : 0;
        const target = localToWorld(lens, { x, y: height });
        const direction = normalize(sub(target, origin));
        if (dot(direction, dir) <= 0) continue;
        const index = i * F_APERTURE_SAMPLES + j;
        for (const w of wavelengths) {
          pushRay(index, origin, direction, w, i);
          if (isSpherical(lens.kind)) rays[rays.length - 1].guide = i === 1 && j < 2;
        }
      }
    }
    return rays;
  }

  return rays;
}

/* ---------- 元件元数据（标签、参数范围、默认值） ---------- */
export interface ParamMeta { label: string; min: number; max: number; step: number; }
export interface ElementDef {
  label: string;
  defaults: ElementParams;
  params: Record<string, ParamMeta>;
}

export const ELEMENT_DEFS: Record<Exclude<ElementKind, 'point-source' | 'fan-source' | 'parallel-source' | 'f-source'>, ElementDef> = {
  'convex-lens': {
    label: '凸透镜', defaults: { f: 10, D: 5, n: 1.5 },
    params: { f: { label: '焦距 f (cm)', min: 2, max: 30, step: 0.5 }, D: { label: '口径 D (cm)', min: 1, max: 12, step: 0.5 } },
  },
  'concave-lens': {
    label: '凹透镜', defaults: { f: -10, D: 5, n: 1.5 },
    params: { f: { label: '焦距 f (cm)', min: -30, max: -2, step: 0.5 }, D: { label: '口径 D (cm)', min: 1, max: 12, step: 0.5 } },
  },
  'plano-convex': {
    label: '平凸透镜', defaults: { f: 12, D: 6, n: 1.5 },
    params: { f: { label: '焦距 f (cm)', min: 2, max: 30, step: 0.5 }, D: { label: '口径 D (cm)', min: 1, max: 12, step: 0.5 } },
  },
  'plano-concave': {
    label: '平凹透镜', defaults: { f: -12, D: 6, n: 1.5 },
    params: { f: { label: '焦距 f (cm)', min: -30, max: -2, step: 0.5 }, D: { label: '口径 D (cm)', min: 1, max: 12, step: 0.5 } },
  },
  'plane-mirror': {
    label: '平面镜', defaults: { L: 8 },
    params: { L: { label: '长度 (cm)', min: 3, max: 20, step: 0.5 } },
  },
  'concave-mirror': {
    label: '凹面镜', defaults: { R: 20, D: 8 },
    params: { R: { label: '曲率半径 R (cm)', min: 5, max: 40, step: 1 }, D: { label: '口径 D (cm)', min: 3, max: 14, step: 0.5 } },
  },
  'convex-mirror': {
    label: '凸面镜', defaults: { R: -20, D: 8 },
    params: { R: { label: '曲率半径 R (cm)', min: -40, max: -5, step: 1 }, D: { label: '口径 D (cm)', min: 3, max: 14, step: 0.5 } },
  },
  'water-tank': {
    label: '水缸', defaults: { n: 1.33, t: 28, w: 10 },
    params: {
      n: { label: '液体折射率 n', min: 1, max: 2, step: 0.01 },
      t: { label: '缸宽 (cm)', min: 8, max: 36, step: 0.5 },
      w: { label: '水深 (cm)', min: 3, max: 14, step: 0.5 },
    },
  },
  'semicircle': {
    label: '半圆形玻璃砖', defaults: { n: 1.5, radius: 8 },
    params: {
      n: { label: '玻璃折射率 n', min: 1.1, max: 2.2, step: 0.01 },
      radius: { label: '半径 (cm)', min: 4, max: 10, step: 0.5 },
    },
  },
  'glass-block': {
    label: '玻璃砖', defaults: { n: 1.5, t: 5, w: 12 },
    params: {
      n: { label: '折射率 n', min: 1, max: 2.2, step: 0.01 },
      t: { label: '宽度 (cm)', min: 1, max: 30, step: 0.5 },
      w: { label: '高度 (cm)', min: 3, max: 16, step: 0.5 },
    },
  },
  'prism': {
    label: '三棱镜', defaults: { A: 60, H: 6 },
    params: { A: { label: '顶角 A (°)', min: 20, max: 90, step: 1 }, H: { label: '高度 (cm)', min: 3, max: 12, step: 0.5 } },
  },
  'blocker': {
    label: '遮光板', defaults: { L: 4 },
    params: { L: { label: '长度 (cm)', min: 0.5, max: 20, step: 0.5 } },
  },
  'screen': {
    label: '光屏', defaults: { W: 10 },
    params: { W: { label: '宽度 (cm)', min: 4, max: 20, step: 0.5 } },
  },
};

export const SOURCE_DEFS: Record<'point-source' | 'fan-source' | 'parallel-source' | 'f-source', ElementDef> = {
  'point-source': {
    label: '点光源', defaults: { wavelength: 0 },
    params: {
      wavelength: { label: '波长 (nm，0=白光)', min: 0, max: 780, step: 10 },
    },
  },
  'fan-source': {
    label: '扇形光源', defaults: { wavelength: 0, rays: 16, angle: 20 },
    params: {
      wavelength: { label: '波长 (nm，0=白光)', min: 0, max: 780, step: 10 },
      rays: { label: '光线数', min: 2, max: 40, step: 1 },
      angle: { label: '张角 (°)', min: 5, max: 20, step: 5 },
    },
  },
  'parallel-source': {
    label: '平行光源', defaults: { wavelength: 0, rays: 7, spacing: 1.5, angle: 0 },
    params: {
      wavelength: { label: '波长 (nm，0=白光)', min: 0, max: 780, step: 10 },
      rays: { label: '光线数', min: 2, max: 20, step: 1 },
      spacing: { label: '间距 (cm)', min: 0.5, max: 4, step: 0.1 },
      angle: { label: '角度 (°)', min: -MAX_PARAXIAL_ANGLE_DEG, max: MAX_PARAXIAL_ANGLE_DEG, step: 1 },
    },
  },
  'f-source': {
    label: 'F 光源',
    defaults: { wavelength: 0, height: 4 },
    params: {
      wavelength: { label: '波长 (nm，0=白光)', min: 0, max: 780, step: 10 },
      height: { label: '高度 (cm)', min: 0.5, max: 8, step: 0.5 },
    },
  },
};

export function defaultParams(kind: ElementKind): ElementParams {
  if (kind === 'point-source' || kind === 'fan-source' || kind === 'parallel-source' || kind === 'f-source') {
    return { ...SOURCE_DEFS[kind].defaults };
  }
  return { ...ELEMENT_DEFS[kind].defaults };
}

export function elementLabel(kind: ElementKind): string {
  if (kind === 'point-source' || kind === 'fan-source' || kind === 'parallel-source' || kind === 'f-source') return SOURCE_DEFS[kind].label;
  return ELEMENT_DEFS[kind].label;
}

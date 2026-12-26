/** 光路追迹主循环 */
import {
  OpticalElement, Hit, BoundaryReading, intersect, propagate, emitRays,
} from './elements.js';
import type { Ray, ScreenRayHit, Segment } from './ray.js';
import { isImagingElement } from './image.js';

export interface TraceResult {
  boundaries: Map<string, BoundaryReading>;
  segments: Segment[];
  /** 光屏 id → 命中点列表 */
  screenHits: Map<string, ScreenRayHit[]>;
  /** 光屏 id → 光源 id → 命中点列表 */
  screenHitsBySource: Map<string, Map<string, ScreenRayHit[]>>;
}

const MAX_DEPTH = 14;
const MAX_SEGMENTS = 4000;
const FAR = 200; // cm，光线无命中时画到远处

interface HitEntry { hit: Hit; el: OpticalElement }

export function traceScene(elements: OpticalElement[]): TraceResult {
  const sources = elements.filter((e) => e.kind === 'point-source' || e.kind === 'fan-source' || e.kind === 'parallel-source' || e.kind === 'f-source');
  const obstacles = elements.filter((e) => e.kind !== 'point-source' && e.kind !== 'fan-source' && e.kind !== 'parallel-source' && e.kind !== 'f-source');
  const segments: Segment[] = [];
  const screenHits = new Map<string, ScreenRayHit[]>();
  const screenHitsBySource = new Map<string, Map<string, ScreenRayHit[]>>();

  const boundaries = new Map<string, BoundaryReading>();
  const queue: Ray[] = [];
  const lens = obstacles.find((el) => isImagingElement(el.kind));
  for (const s of sources) {
    queue.push(...emitRays(s, s.rotation, lens));
  }

  for (let cursor = 0; cursor < queue.length; cursor++) {
    const ray = queue[cursor];
    if (ray.depth > MAX_DEPTH || segments.length > MAX_SEGMENTS) continue;

    let best: HitEntry | null = null;
    let nearest = Infinity;
    for (const el of obstacles) {
      const h = intersect(el, ray);
      if (!h) continue;
      // 遮光板贴在透镜面上时，先吸收落在遮挡范围内的光线。
      const distance = el.kind === 'blocker' ? h.distance - 1e-8 : h.distance;
      if (distance < nearest) {
        nearest = distance;
        best = { hit: h, el };
      }
    }

    if (!best) {
      segments.push({
        a: ray.origin, guide: ray.guide,
        fPoint: ray.fPoint,
        b: { x: ray.origin.x + ray.dir.x * FAR, y: ray.origin.y + ray.dir.y * FAR },
        wavelength: ray.wavelength,
        intensity: ray.intensity,
      });
      continue;
    }

    const result = propagate(best.el, ray, best.hit);
    const boundary = result.boundary;
    if (boundary && !boundaries.has(best.el.id) &&
        (best.el.kind !== 'prism' || boundary.inside) &&
        (best.el.kind !== 'semicircle' || boundary.diameter)) {
      boundaries.set(best.el.id, boundary);
    }
    segments.push(...result.segments);
    if (result.screenHits && result.screenHits.length > 0) {
      const hits = result.screenHits.map((point) => ({
        rayId: ray.rayId, sourceId: ray.sourceId, lensId: ray.lensId, fPoint: ray.fPoint, point, wavelength: ray.wavelength,
      }));
      const arr = screenHits.get(best.el.id) ?? [];
      arr.push(...hits);
      screenHits.set(best.el.id, arr);
      if (ray.sourceId) {
        const bySource = screenHitsBySource.get(best.el.id) ?? new Map<string, ScreenRayHit[]>();
        const sourceHits = bySource.get(ray.sourceId) ?? [];
        sourceHits.push(...hits);
        bySource.set(ray.sourceId, sourceHits);
        screenHitsBySource.set(best.el.id, bySource);
      }
    }
    queue.push(...result.rays);
  }

  return { segments, boundaries, screenHits, screenHitsBySource };
}

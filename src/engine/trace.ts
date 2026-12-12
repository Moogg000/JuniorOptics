/** 光路追迹主循环 */
import {
  OpticalElement, Hit, intersect, propagate, emitRays,
} from './elements.js';
import type { Ray, Segment } from './ray.js';
import type { Vec2 } from './vector.js';

export interface TraceResult {
  segments: Segment[];
  /** 光屏 id → 命中点列表 */
  screenHits: Map<string, Vec2[]>;
}

const MAX_DEPTH = 14;
const MAX_SEGMENTS = 4000;
const FAR = 200; // cm，光线无命中时画到远处

interface HitEntry { hit: Hit; el: OpticalElement }

export function traceScene(elements: OpticalElement[]): TraceResult {
  const sources = elements.filter((e) => e.kind === 'point-source' || e.kind === 'fan-source' || e.kind === 'parallel-source' || e.kind === 'f-source');
  const obstacles = elements.filter((e) => e.kind !== 'point-source' && e.kind !== 'fan-source' && e.kind !== 'parallel-source' && e.kind !== 'f-source');
  const segments: Segment[] = [];
  const screenHits = new Map<string, Vec2[]>();

  const queue: Ray[] = [];
  for (const s of sources) queue.push(...emitRays(s));

  while (queue.length > 0) {
    const ray = queue.shift()!;
    if (ray.depth > MAX_DEPTH || segments.length > MAX_SEGMENTS) continue;

    let best: HitEntry | null = null;
    for (const el of obstacles) {
      const h = intersect(el, ray);
      if (h && (best === null || h.distance < best.hit.distance)) best = { hit: h, el };
    }

    if (!best) {
      segments.push({
        a: ray.origin,
        b: { x: ray.origin.x + ray.dir.x * FAR, y: ray.origin.y + ray.dir.y * FAR },
        wavelength: ray.wavelength,
        intensity: ray.intensity,
      });
      continue;
    }

    const result = propagate(best.el, ray, best.hit);
    segments.push(...result.segments);
    if (result.screenHits && result.screenHits.length > 0) {
      const arr = screenHits.get(best.el.id) ?? [];
      arr.push(...result.screenHits);
      screenHits.set(best.el.id, arr);
    }
    queue.push(...result.rays);
  }

  return { segments, screenHits };
}

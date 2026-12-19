/** 光线与线段 */
import type { Vec2 } from './vector.js';

export interface Ray {
  sourceId?: string;
  /** 最近一次通过的透镜，区分成像光线和绕过口径的直射光。 */
  lensId?: string;
  /** 同一几何光线的各波长副本共享此 ID。 */
  rayId: string;
  origin: Vec2;
  dir: Vec2;        // 单位向量
  wavelength: number; // nm
  intensity: number;  // 0..1
  depth: number;      // 已发生的反射/折射次数
}

export interface ScreenRayHit {
  rayId: string;
  lensId?: string;
  point: Vec2;
  wavelength: number;
}

export function geometryRayId(sourceId: string, index: number): string {
  return `${sourceId}::${index}`;
}

/** 用于绘制的线段 */
export interface Segment {
  a: Vec2;
  b: Vec2;
  wavelength: number;
  intensity: number;
}

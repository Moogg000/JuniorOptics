/** 光线与线段 */
import type { Vec2 } from './vector.js';

export interface Ray {
  origin: Vec2;
  dir: Vec2;        // 单位向量
  wavelength: number; // nm
  intensity: number;  // 0..1
  depth: number;      // 已发生的反射/折射次数
}

/** 用于绘制的线段 */
export interface Segment {
  a: Vec2;
  b: Vec2;
  wavelength: number;
  intensity: number;
}
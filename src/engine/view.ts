/** 工作台视图：缩放 / 平移（纯函数，可独立测试） */
export const BASE_W = 800;
export const BASE_H = 600;
export const MIN_SCALE = 0.05;
export const MAX_SCALE = 4;

export interface ViewState {
  /** 1 = 原始大小，>1 放大，<1 缩小 */
  scale: number;
  /** 视野中心在 SVG 用户坐标系中的位置 */
  cx: number;
  cy: number;
}

export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

// 自动适配只在内容越界时调整，手动适配则居中并尽量放大。
export function fitView(view: ViewState, bounds: ViewBox, automatic: boolean): ViewState {
  const box = viewBox(view);
  const mx = box.w * 0.025, my = box.h * 0.025;
  if (automatic && bounds.x >= box.x + mx && bounds.y >= box.y + my &&
      bounds.x + bounds.w <= box.x + box.w - mx && bounds.y + bounds.h <= box.y + box.h - my) return view;
  const scale = clampScale(0.9 * Math.min(BASE_W / Math.max(1, bounds.w), BASE_H / Math.max(1, bounds.h)));
  return {
    scale: automatic ? Math.min(view.scale, scale) : scale,
    cx: bounds.x + bounds.w / 2,
    cy: bounds.y + bounds.h / 2,
  };
}

/** 靠近边缘时逐渐加速，单位为屏幕像素/秒。 */
export function edgeSpeed(offset: number, size: number): number {
  const band = Math.min(48, size * 0.15);
  if (band <= 0) return 0;
  const depth = Math.max(0, Math.min(1, 1 - Math.min(offset, size - offset) / band));
  return Math.sign(offset - size / 2) * 360 * depth ** 2;
}

export function clampScale(s: number): number {
  if (!Number.isFinite(s) || s <= 0) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
}

export function viewBox(v: ViewState): ViewBox {
  const w = BASE_W / v.scale;
  const h = BASE_H / v.scale;
  return { x: v.cx - w / 2, y: v.cy - h / 2, w, h };
}

/**
 * 以 anchor（SVG 用户坐标）为不动点缩放。
 * factor > 1 放大，< 1 缩小；缩放幅度受 MIN/MAX_SCALE 限制。
 */
export function zoomAt(v: ViewState, anchor: { x: number; y: number }, factor: number): ViewState {
  const scale = clampScale(v.scale * (Number.isFinite(factor) && factor > 0 ? factor : 1));
  const k = scale / v.scale;
  const vb = viewBox(v);
  const cx = vb.x + vb.w / 2;
  const cy = vb.y + vb.h / 2;
  return {
    scale,
    cx: anchor.x - (anchor.x - cx) / k,
    cy: anchor.y - (anchor.y - cy) / k,
  };
}

/** 平移：dx/dy 为 SVG 用户坐标单位（向右 / 向下为正）。 */
export function panView(v: ViewState, dx: number, dy: number): ViewState {
  return { ...v, cx: v.cx - dx, cy: v.cy - dy };
}

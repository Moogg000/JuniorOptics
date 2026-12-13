/** 色散与波长 → 颜色 */
/** Cauchy 公式：n(λ) = A + B / λ²，λ 单位 μm */
export const CAUCHY_A = 1.5046;
export const CAUCHY_B = 0.0042;
export const MIN_VISIBLE_WAVELENGTH_NM = 380;
export const MAX_VISIBLE_WAVELENGTH_NM = 780;

export function refractiveIndex(wavelengthNm: number, a = CAUCHY_A, b = CAUCHY_B): number {
  const clamped = Math.max(MIN_VISIBLE_WAVELENGTH_NM, Math.min(MAX_VISIBLE_WAVELENGTH_NM, wavelengthNm));
  const um = clamped / 1000;
  return a + b / (um * um);
}

/** 白光分裂用的代表波长（nm） */
export const REPRESENTATIVE_WAVELENGTHS = [400, 470, 520, 570, 610, 700];

const COLOR_STOPS: Array<[number, [number, number, number]]> = [
  [380, [128, 0, 255]],
  [460, [0, 80, 255]],
  [500, [0, 200, 200]],
  [530, [0, 200, 60]],
  [570, [180, 220, 0]],
  [600, [255, 180, 0]],
  [630, [255, 60, 0]],
  [700, [220, 0, 0]],
  [780, [160, 0, 0]],
];

/** 波长近似转 RGB 颜色 */
export function wavelengthToColor(w: number): string {
  const clamped = Math.max(380, Math.min(780, w));
  for (let i = 0; i < COLOR_STOPS.length - 1; i++) {
    const [w0, c0] = COLOR_STOPS[i];
    const [w1, c1] = COLOR_STOPS[i + 1];
    if (clamped >= w0 && clamped <= w1) {
      const t = (clamped - w0) / (w1 - w0);
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * t);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * t);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * t);
      return `rgb(${r}, ${g}, ${b})`;
    }
  }
  return 'rgb(255, 255, 255)';
}

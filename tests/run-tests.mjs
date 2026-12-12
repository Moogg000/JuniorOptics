/**
 * 引擎回归测试：node tests/run-tests.mjs
 * 先用 esbuild 把 TS 引擎打包成可运行的 ESM，再跑断言。
 */
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const outfile = path.resolve('node_modules/.cache/engine-test.mjs');
await build({
  entryPoints: [path.resolve('src/engine/index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile,
  logLevel: 'silent',
});
const engine = await import(pathToFileURL(outfile).href + '?t=' + Date.now());
const historyFile = path.resolve('node_modules/.cache/history-test.mjs');
await build({ entryPoints: [path.resolve('src/ui/history.ts')], bundle: true, format: 'esm', platform: 'node', outfile: historyFile, logLevel: 'silent' });
const { HistoryStack } = await import(pathToFileURL(historyFile).href + '?t=' + Date.now());
const {
  traceScene, computeImages, emitRays, imageDistance, lensImageDescription,
  refractiveIndex, reflect, refract,
  decodeScene, encodeScene, sanitizeSceneData,
  viewBox, zoomAt, panView, clampScale, MIN_SCALE, MAX_SCALE,
  F_SOURCE_POINTS, F_SOURCE_EDGES, computeFImage, defaultParams,
} = engine;

let pass = 0, fail = 0;
function ok(cond, msg) {
  try { assert.ok(cond); pass++; }
  catch { fail++; console.error('FAIL:', msg); }
}
const close = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const ang = (s) => (Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x) * 180) / Math.PI;

// 1. 反射定律
{
  const r = reflect({ x: 0.866, y: 0.5 }, { x: -1, y: 0 });
  ok(close(r.x, -0.866, 1e-3) && close(r.y, 0.5, 1e-3), 'reflect off vertical mirror');
}
// 2. 斯涅尔折射
{
  const r = refract({ x: 0.866, y: 0.5 }, { x: -1, y: 0 }, 1, 1.5);
  ok(close(0.5 / r.y, 1.5, 1e-3), 'snell air->glass');
}
// 3. 全反射
{
  const r = refract({ x: 0.5, y: 0.866 }, { x: 1, y: 0 }, 1.5, 1);
  ok(r === null, 'total internal reflection');
}
// 4. 薄透镜公式 + 成像性质
ok(close(imageDistance(10, 20), 20), 'lens v=2f');
ok(close(imageDistance(10, 15), 30), 'lens u=15 -> v=30');
ok(close(imageDistance(10, 5), -10), 'lens u<f virtual');
ok(lensImageDescription(10, 25).includes('缩小'), 'u>2f desc');
ok(lensImageDescription(10, 7).includes('虚像'), 'u<f desc');
// 5. 色散
ok(refractiveIndex(400) > refractiveIndex(700), 'dispersion order');
// 6. 光源语义
{
  const ps = { id: 's', kind: 'point-source', position: { x: -20, y: 0 }, rotation: 0, params: { wavelength: 550 } };
  const psw = { ...ps, params: { wavelength: 0 } };
  const fan = { id: 'f', kind: 'fan-source', position: { x: -20, y: 0 }, rotation: 0, params: { wavelength: 550, rays: 16, angle: 40 } };
  ok(emitRays(ps).length === 1, 'point-source mono = 1 ray');
  ok(emitRays(psw).length === 6, 'point-source white = 6 rays');
  ok(emitRays(fan).length === 16, 'fan-source mono = 16 rays');
}
// 7. 凸透镜会聚
{
  const src = { id: 's', kind: 'fan-source', position: { x: -20, y: 0 }, rotation: 0, params: { wavelength: 550, rays: 16, angle: 40 } };
  const lens = { id: 'l', kind: 'convex-lens', position: { x: 0, y: 0 }, rotation: 0, params: { f: 10, D: 6, n: 1.5 } };
  const screen = { id: 'sc', kind: 'screen', position: { x: 20, y: 0 }, rotation: 0, params: { W: 10 } };
  const r = traceScene([src, lens, screen]);
  const hits = r.screenHits.get('sc') ?? [];
  ok(hits.length > 0, 'convex image on screen');
  const cx = hits.reduce((a, b) => a + b.x, 0) / Math.max(1, hits.length);
  ok(Math.abs(cx - 20) < 1.5, `convex image x≈20 (got ${cx.toFixed(2)})`);
}
// 8. 凹透镜虚焦点
{
  const src = { id: 's', kind: 'parallel-source', position: { x: -15, y: 0 }, rotation: 0, params: { wavelength: 550, rays: 5, spacing: 1.5, angle: 0 } };
  const lens = { id: 'l', kind: 'concave-lens', position: { x: 0, y: 0 }, rotation: 0, params: { f: -10, D: 6, n: 1.5 } };
  const r = traceScene([src, lens]);
  const xs = [];
  for (const s of r.segments) {
    if (Math.abs(s.a.x) < 0.6 && s.b.x > s.a.x && Math.abs(s.b.y - s.a.y) > 0.01) {
      const t = -s.a.y / (s.b.y - s.a.y);
      xs.push(s.a.x + t * (s.b.x - s.a.x));
    }
  }
  const mean = xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  ok(xs.length > 0 && mean > -13 && mean < -7, `concave virtual focus ~-10 (got ${mean.toFixed(2)})`);
}
// 9. 玻璃砖平行侧移
{
  const src = { id: 's', kind: 'parallel-source', position: { x: -15, y: 0 }, rotation: (10 * Math.PI) / 180, params: { wavelength: 550, rays: 3, spacing: 0.8, angle: 10 } };
  const gb = { id: 'g', kind: 'glass-block', position: { x: 0, y: 0 }, rotation: 0, params: { n: 1.5, t: 5, w: 12 } };
  const r = traceScene([src, gb]);
  const outs = r.segments.filter((s) => s.a.x > 2.49).map(ang);
  ok(outs.length > 0 && outs.every((a) => Math.abs(a - 10) < 0.5), 'glass block exit parallel');
}
// 10. 三棱镜偏折 + 分光
{
  const src = { id: 's', kind: 'parallel-source', position: { x: -15, y: 0 }, rotation: 0, params: { wavelength: 0, rays: 3, spacing: 1.5, angle: 0 } };
  const pr = { id: 'p', kind: 'prism', position: { x: 0, y: 0 }, rotation: 0, params: { A: 60, H: 6 } };
  const r = traceScene([src, pr]);
  const outs = r.segments.filter((s) => s.a.x > 0.1);
  ok(outs.length > 0 && outs.every((s) => ang(s) < -10), 'prism deflects');
  ok(new Set(r.segments.map((s) => s.wavelength)).size >= 4, 'prism dispersion');
}

// 11. 场景链接：损坏条目丢弃 + 合法场景往返
{
  const good = [
    { id: 'a', kind: 'fan-source', position: { x: -20, y: 0 }, rotation: 0, params: { wavelength: 0, rays: 16, angle: 40 } },
    { id: 'b', kind: 'convex-lens', position: { x: 0, y: 0 }, rotation: 0, params: { f: 10, D: 6, n: 1.5 } },
  ];
  const code = encodeScene(good);
  const back = decodeScene('#config=' + code);
  ok(back !== null && back.length === 2, 'scene link roundtrip');
  ok(!!back && back[1].kind === 'convex-lens' && back[1].params.f === 10, 'scene link keeps params');

  const messy = '#config=' + Buffer.from(JSON.stringify([
    { kind: 'bogus', pos: [0, 0], rot: 0, params: {} },
    { kind: 'fan-source', pos: [0, 0], rot: 0, params: {} },
    { kind: 'convex-lens', pos: ['x', 0], rot: 0, params: {} },
    { kind: 'convex-lens', pos: [0, 0], rot: 0, params: { f: 8, D: 5, n: 1.5 } },
  ])).toString('base64');
  const cleaned = decodeScene(messy);
  ok(cleaned !== null && cleaned.length === 2, 'sanitize drops invalid scene items');
  ok(!!cleaned && cleaned[0].kind === 'fan-source' && cleaned[1].params.f === 8, 'sanitize keeps valid items');

  ok(sanitizeSceneData({}).length === 0, 'sanitize rejects non-array');
  ok(decodeScene('not-base64!!!') === null, 'decode garbage returns null');
}

// 12. 工作台视图：viewBox / 锚点缩放 / 平移 / 边界
{
  const v0 = { scale: 1, cx: 400, cy: 300 };
  const vb = viewBox(v0);
  ok(close(vb.x, 0) && close(vb.y, 0) && close(vb.w, 800) && close(vb.h, 600), 'viewBox base');

  const z = zoomAt(v0, { x: 500, y: 300 }, 2);
  ok(close(z.scale, 2), 'zoom doubles scale');
  const vb2 = viewBox(z);
  ok(close((500 - vb.x) / vb.w, (500 - vb2.x) / vb2.w, 1e-6), 'zoom keeps anchor position');

  const p = panView(v0, 20, 10);
  ok(close(p.cx, 380) && close(p.cy, 290), 'pan shifts center');

  ok(clampScale(0.01) === MIN_SCALE, 'clamp to min');
  ok(clampScale(100) === MAX_SCALE, 'clamp to max');
  ok(clampScale(NaN) === 1, 'clamp invalid falls back to 1');
}

// 13. F 光源：形状定义、发光、成像计算
{
  ok(F_SOURCE_POINTS.length === 5, 'F source has 5 key points');
  ok(F_SOURCE_EDGES.every(([a, b]) => a >= 0 && a < 5 && b >= 0 && b < 5), 'F edges use valid indices');

  const fs = {
    id: 'fs', kind: 'f-source', position: { x: -20, y: 0 },
    rotation: 0, params: { wavelength: 0, height: 4 },
  };
  const rays = emitRays(fs);
  ok(rays.length === 5, 'f-source emits 5 rays');
  ok(rays.every((r) => r.origin.x >= -20 && r.origin.x <= -17), 'f-source rays near source x');
  ok(rays.every((r) => r.wavelength === 550), 'f-source white defaults to 550 nm');

  const lens = {
    id: 'l', kind: 'convex-lens', position: { x: 0, y: 0 },
    rotation: 0, params: { f: 10, D: 12, n: 1.5 },
  };

  // u = 20, f = 10 → v = 20, m = -1（等大倒立实像）
  const img1 = computeFImage([fs, lens]);
  ok(img1.visible && img1.real, 'u=2f real image');
  ok(close(img1.magnification, 1), 'u=2f same size');
  ok(img1.inverted, 'u=2f inverted');
  ok(close(img1.imagePoints[0].y, 2) && close(img1.imagePoints[1].y, -2), 'u=2f P0/P1 swapped');

  // u = 15, f = 10 → v = 30, m = -2（放大倒立实像）
  const fs15 = { ...fs, position: { x: -15, y: 0 } };
  const img2 = computeFImage([fs15, lens]);
  ok(close(img2.magnification, 2) && img2.inverted, 'u=1.5f enlarged inverted');

  // u = 5, f = 10 → v = -10, m = 2（正立放大虚像）
  const fs5 = { ...fs, position: { x: -5, y: 0 } };
  const img3 = computeFImage([fs5, lens]);
  ok(!img3.real && img3.inverted === false, 'u<f virtual upright');
  ok(close(img3.magnification, 2), 'u<f magnified');

  // 缺少透镜或光源 → 不可见
  ok(!computeFImage([fs]).visible, 'no lens → invisible');
  ok(!computeFImage([lens]).visible, 'no f-source → invisible');

  const defs = defaultParams('f-source');
  ok(defs.height === 4 && defs.wavelength === 0, 'f-source default params');
}

// 14. UI 历史栈：撤销/重做/新操作清除重做项
{
  const h = new HistoryStack(2);
  h.push('a'); h.push('b'); h.push('c');
  ok(h.undo('now') === 'c', 'history undo returns newest snapshot');
  ok(h.redo('current') === 'now', 'history redo restores undone snapshot');
  h.undo('later'); h.push('fresh');
  ok(h.redo('current') === null, 'new history item clears redo stack');
  ok(h.undo('current') === 'fresh' && h.undo('current') === 'b', 'history respects size limit');
}

console.log(`\n引擎测试：${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);

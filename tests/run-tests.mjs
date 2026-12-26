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
  decodeScene, encodeScene, decodeScenePayload, sanitizeSceneData,
  viewBox, zoomAt, panView, clampScale, MIN_SCALE, MAX_SCALE,
  F_SOURCE_POINTS, F_SOURCE_EDGES, F_APERTURE_SAMPLES, computeFImage, measureFScreen, defaultParams,
  intersect, propagate, pointInPolygon, escapeCsvCell, screenHitStatistics,
  screenCapturesFImage, screenCapturesImage, sanitizeRecords, MAX_SCENE_ELEMENTS, MAX_SCENE_RECORDS,
  MAX_OBSERVATION_LENGTH, MAX_SCENE_HASH_LENGTH, ELEMENT_DEFS, PRESETS,
  normalize, sanitizeObservation, geometryRayId, maxLensAperture,
  MAX_PARAXIAL_ANGLE_DEG, MAX_PARAXIAL_MARGINAL_SLOPE,
  constrainScenePosition, positionWithinBounds, POSITION_LIMIT,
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
ok(imageDistance(10, -5) === null, 'object on the lens right side has no supported image distance');
ok(imageDistance(0, 5) === null, 'zero focal length has no supported image distance');
ok(lensImageDescription(10, 25).includes('缩小'), 'u>2f desc');
ok(lensImageDescription(10, 7).includes('虚像'), 'u<f desc');
ok(lensImageDescription(10, -5).includes('透镜右侧'), 'right-side object gets an explicit unsupported description');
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
  const whiteFan = emitRays({ ...fan, params: { ...fan.params, wavelength: 0 } });
  const idsByRay = new Map();
  for (const ray of whiteFan) idsByRay.set(ray.rayId, (idsByRay.get(ray.rayId) ?? 0) + 1);
  ok(idsByRay.size === 16 && [...idsByRay.values()].every((count) => count === 6),
    'white wavelengths share one stable id per geometric fan ray');
  ok(whiteFan[0].rayId === geometryRayId('f', 0) && whiteFan[6].rayId === geometryRayId('f', 1),
    'geometric ray ids follow source ray order');
}
// 7. 凸透镜会聚
{
  const src = { id: 's', kind: 'fan-source', position: { x: -20, y: 0 }, rotation: 0, params: { wavelength: 550, rays: 16, angle: 40 } };
  const lens = { id: 'l', kind: 'convex-lens', position: { x: 0, y: 0 }, rotation: 0, params: { f: 10, D: 6, n: 1.5 } };
  const screen = { id: 'sc', kind: 'screen', position: { x: 20, y: 0 }, rotation: 0, params: { W: 10 } };
  const r = traceScene([src, lens, screen]);
  const hits = r.screenHits.get('sc') ?? [];
  ok(hits.length > 0, 'convex image on screen');
  const cx = hits.reduce((a, b) => a + b.point.x, 0) / Math.max(1, hits.length);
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
  const src = { id: 's', kind: 'parallel-source', position: { x: -15, y: 0 }, rotation: (10 * Math.PI) / 180, params: { wavelength: 550, rays: 3, spacing: 0.8, angle: 0 } };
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
  ok(rays.length === 30, 'white F source emits all representative wavelengths for five keypoints');
  ok(rays.every((r) => r.origin.x >= -20 && r.origin.x <= -17), 'f-source rays near source x');
  const whiteRayCounts = new Map();
  for (const ray of rays) whiteRayCounts.set(ray.rayId, (whiteRayCounts.get(ray.rayId) ?? 0) + 1);
  ok(whiteRayCounts.size === 5 && [...whiteRayCounts.values()].every((count) => count === 6) &&
    new Set(rays.map((ray) => ray.wavelength)).size === 6,
  'white F wavelengths share a stable ray id per keypoint');
  const monoRays = emitRays({ ...fs, params: { ...fs.params, wavelength: 550 } });
  ok(monoRays.length === 5 && monoRays.every((ray) => ray.wavelength === 550) &&
    new Set(monoRays.map((ray) => ray.rayId)).size === 5,
  'monochromatic F source emits one ray per keypoint');

  const lens = {
    id: 'l', kind: 'convex-lens', position: { x: 0, y: 0 },
    rotation: 0, params: { f: 10, D: 12, n: 1.5 },
  };
  const screen = {
    id: 'f-screen', kind: 'screen', position: { x: 20, y: 0 },
    rotation: 0, params: { W: 10 },
  };
  const whiteScreenHits = traceScene([fs, lens, screen]).screenHits.get(screen.id) ?? [];
  ok(whiteScreenHits.length === 30 * F_APERTURE_SAMPLES &&
    new Set(whiteScreenHits.map((hit) => hit.rayId)).size === 5 * F_APERTURE_SAMPLES &&
    new Set(whiteScreenHits.map((hit) => hit.wavelength)).size === 6,
  'white F screen trace retains each wavelength for all sampled rays');
  const monoScreenHits = traceScene([
    { ...fs, params: { ...fs.params, wavelength: 550 } }, lens, screen,
  ]).screenHits.get(screen.id) ?? [];
  ok(monoScreenHits.length === 5 * F_APERTURE_SAMPLES && new Set(monoScreenHits.map((hit) => hit.rayId)).size === 5 * F_APERTURE_SAMPLES &&
    monoScreenHits.every((hit) => hit.wavelength === 550),
  'monochromatic F screen trace retains all aperture samples');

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
  ok(engine.SOURCE_DEFS['f-source'].params.height.min === 0.5,
    'F source minimum height reaches the paraxial f=2 cm aperture limit');
}

// 14. 介质内部全反射与球面镜
{
  const gb = { id: 'g', kind: 'glass-block', position: { x: 0, y: 0 }, rotation: 0, params: { n: 1.5, t: 5, w: 12 } };
  const ray = { origin: { x: 0, y: 0 }, dir: { x: 0.6, y: 0.8 }, wavelength: 550, intensity: 1, depth: 0 };
  const hit = intersect(gb, ray);
  ok(hit !== null, 'TIR test finds glass interface');
  if (hit) {
    const out = propagate(gb, ray, hit);
    ok(out.rays.length === 1, 'TIR generates reflected continuation ray');
    ok(out.rays[0].intensity < 1 && out.rays[0].depth === 1, 'TIR reflected ray preserves trace semantics');
    const ro = out.rays[0].origin;
    ok(Math.abs(ro.x) <= 2.5 && Math.abs(ro.y) <= 6, 'TIR reflected origin is inside glass block');
    ok(Math.abs(ro.x - hit.point.x) > 1e-7 || Math.abs(ro.y - hit.point.y) > 1e-7, 'TIR reflected origin is offset from boundary');
  }
  const insideSource = { id: 'inside', kind: 'point-source', position: { x: 0, y: 0 }, rotation: Math.atan2(0.8, 0.6), params: { wavelength: 550 } };
  const tracedGlass = traceScene([insideSource, gb]);
  ok(tracedGlass.segments.length >= 2, 'glass TIR continues tracing inside the medium');

  const prism = { id: 'pr', kind: 'prism', position: { x: 0, y: 0 }, rotation: 0, params: { A: 60, H: 6 } };
  const prismRay = { origin: { x: 0, y: 0 }, dir: { x: 0.8, y: -0.6 }, wavelength: 550, intensity: 1, depth: 0 };
  const prismHit = intersect(prism, prismRay);
  ok(prismHit !== null, 'prism TIR test finds internal interface');
  if (prismHit) {
    const prismOut = propagate(prism, prismRay, prismHit);
    ok(prismOut.rays.length === 1, 'prism generates TIR continuation ray');
    const ro = prismOut.rays[0].origin;
    ok(Math.abs(ro.x) < 6 && ro.y > -3.2 && ro.y < 3.2, 'prism TIR reflected origin remains near interior');
    ok(Math.abs(ro.x - prismHit.point.x) > 1e-7 || Math.abs(ro.y - prismHit.point.y) > 1e-7, 'prism TIR origin is offset from boundary');
  }
  const prismSource = { id: 'inside-prism', kind: 'point-source', position: { x: 0, y: 0 }, rotation: Math.atan2(-0.6, 0.8), params: { wavelength: 550 } };
  ok(traceScene([prismSource, prism]).segments.length >= 2, 'prism TIR continues tracing');

  const point = { id: 'p', kind: 'point-source', position: { x: -20, y: 3 }, rotation: 0, params: { wavelength: 550 } };
  const concave = { id: 'cm', kind: 'concave-mirror', position: { x: 0, y: 0 }, rotation: 0, params: { R: 20, D: 8 } };
  const convex = { id: 'xm', kind: 'convex-mirror', position: { x: 0, y: 0 }, rotation: 0, params: { R: -20, D: 8 } };
  ok(computeImages([point, concave]).some((m) => m.elementId === 'cm'), 'concave mirror can compute image');
  ok(computeImages([point, convex]).some((m) => m.type === 'virtual'), 'convex mirror remains optional virtual');
  ok(traceScene([point, concave]).segments.length > 0, 'concave mirror traces rays');
  ok(traceScene([point, convex]).segments.length > 0, 'convex mirror traces rays');
}

// 15. 场景范围与快照数据一致性
{
  const bounded = sanitizeSceneData([
    { id: 'convex', kind: 'convex-lens', pos: [500, -500], rot: 10, params: { f: -100, D: 100, n: 9 } },
    { kind: 'concave-lens', pos: [0, 0], rot: -10, params: { f: 100, D: 1 } },
  ]);
  ok(bounded.length === 2 && bounded[0].pos[0] === 200 && bounded[0].pos[1] === -200,
    'legacy elements are constrained to the nearest workbench boundary');
  ok(bounded[0].rot >= -Math.PI && bounded[0].rot <= Math.PI, 'rotation is normalized');
  ok(bounded[1].params.f < 0 && bounded[1].params.D === 1, 'concave sign and parameter bounds are enforced');
  const paraxialBound = sanitizeSceneData([
    { kind: 'convex-lens', pos: [0, 0], rot: 0, params: { f: 2, D: 12 } },
  ]);
  ok(paraxialBound[0].params.D === 1, 'minimum focal length keeps aperture within marginal slope limit');
  ok(positionWithinBounds({ x: -200, y: 200 }) && !positionWithinBounds({ x: 200.01, y: 0 }),
    'scene position bounds include exact endpoints only');
  const constrained = constrainScenePosition({ x: 250, y: -250 });
  ok(constrained.x === 200 && constrained.y === -200, 'workbench position constraint uses URL boundary');
  ok(POSITION_LIMIT === 200, 'workbench and share position limit is 200 cm');
  const outOfBoundsElement = {
    id: 'outside', kind: 'screen', position: { x: 201, y: 0 }, rotation: 0, params: { W: 10 },
  };
  let serializeRejected = false;
  try { encodeScene([outOfBoundsElement]); } catch (error) { serializeRejected = error instanceof RangeError; }
  ok(serializeRejected, 'URL serialization refuses to rewrite out-of-bounds coordinates');
  const outsidePayload = Buffer.from(JSON.stringify({
    version: 2,
    elements: [
      { kind: 'convex-lens', pos: [0, 0], rot: 0, params: { f: 8 } },
      { kind: 'screen', pos: [201, 0], rot: 0, params: { W: 10 } },
    ],
    records: [{ id: 'saved', u: 16, v: 16, description: '实像', receivable: true, observation: '保留' }],
  })).toString('base64');
  const recovered = decodeScenePayload(outsidePayload);
  ok(recovered?.elements.length === 2 && recovered.elements[1].pos[0] === 200 &&
    recovered.records[0].observation === '保留', 'one outlying element preserves the rest of the scene and records');
  for (const u of [8.001, 7.999]) {
    const v = imageDistance(8, u);
    const code = encodeScene([], [{ ...recovered.records[0], u, v }]);
    ok(Math.abs(v) > 10000 && decodeScenePayload(code)?.records[0].v === v,
      'large finite image distances on either side of focus survive sharing');
  }
  ok(sanitizeSceneData([
    { kind: 'screen', pos: [200, -200], rot: 0, params: { W: 10 } },
  ])[0].pos[0] === 200, 'exact position boundary survives sanitization');

  const payload = '#config=' + encodeScene([
    { id: 'kept-id', kind: 'convex-lens', position: { x: 1, y: 2 }, rotation: 0.25, params: { f: 10, D: 6, n: 1.5 } },
  ]);
  const decoded = decodeScenePayload(payload);
  ok(decoded?.elements[0]?.id === 'kept-id', 'element ids survive scene encode/decode');

  const duplicatePayload = '#config=' + encodeScene([
    { id: 'duplicate', kind: 'convex-lens', position: { x: 1, y: 2 }, rotation: 0, params: { f: 10, D: 6, n: 1.5 } },
    { id: 'duplicate', kind: 'screen', position: { x: 10, y: 0 }, rotation: 0, params: { W: 10 } },
  ]);
  const duplicateDecoded = decodeScenePayload(duplicatePayload);
  const elementIds = (duplicateDecoded?.elements ?? []).map((el) => el.id);
  ok(new Set(elementIds).size === 2 && elementIds.every((id) => !!id), 'duplicate element ids are regenerated uniquely');

  const recordPayload = {
    version: 2,
    elements: [{ kind: 'convex-lens', pos: [0, 0], rot: 0, params: { f: 10, D: 6, n: 1.5 } }],
    records: [
      { id: 'same-record', u: 10, v: 10, description: '实像', receivable: true, observation: '=SUM(1,1)' },
      { id: 'same-record', u: 5, v: -10, description: '虚像', receivable: false, observation: '@攻击' },
    ],
  };
  const recordCode = '#config=' + Buffer.from(JSON.stringify(recordPayload)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const recordDecoded = decodeScenePayload(recordCode);
  const recordIds = (recordDecoded?.records ?? []).map((r) => r.id);
  ok(new Set(recordIds).size === 2, 'duplicate record ids are regenerated uniquely');

  ok(escapeCsvCell('=SUM(A1)').startsWith(`"'`), 'CSV equals formula is neutralized');
  ok(escapeCsvCell('  +SUM(A1)').startsWith(`"'`), 'CSV leading whitespace formula is neutralized');
  ok(escapeCsvCell('\t=SUM(A1)').startsWith(`"'`), 'CSV tab formula is neutralized');
  ok(escapeCsvCell('\n@攻击').startsWith(`"'`), 'CSV newline formula is neutralized');
  ok(escapeCsvCell('-1').startsWith(`"'`) && escapeCsvCell('@bad').startsWith(`"'`) && escapeCsvCell('+1').startsWith(`"'`), 'CSV - and @ formulas are neutralized');
}

// 16. UI 历史栈：撤销/重做/新操作清除重做项
{
  const h = new HistoryStack(2);
  h.push('a'); h.push('b'); h.push('c');
  ok(h.undo('now')?.value === 'c', 'history undo returns newest snapshot');
  ok(h.redo('current')?.value === 'now', 'history redo restores undone snapshot');
  h.undo('later'); h.push('fresh');
  ok(h.redo('current') === null, 'new history item clears redo stack');
  ok(h.undo('current')?.value === 'fresh' && h.undo('current')?.value === 'b', 'history respects size limit');
}

// 17. 平行光源角度、预设参数及镜面尺寸
{
  const source = {
    id: 'angled', kind: 'parallel-source', position: { x: -18, y: 0 },
    rotation: 0, params: { wavelength: 550, rays: 3, spacing: 1, angle: 10 },
  };
  const rays = emitRays(source);
  ok(close(Math.atan2(rays[0].dir.y, rays[0].dir.x), Math.PI / 18), 'parallel-source angle changes emitted direction');
  const glassPreset = PRESETS.find((preset) => preset.id === 'glass');
  const presetSource = { ...source, params: { ...source.params, ...glassPreset.elements[0].params } };
  const glass = {
    id: 'glass-preset', kind: 'glass-block', position: { x: 0, y: 0 }, rotation: 0,
    params: { ...defaultParams('glass-block'), ...glassPreset.elements[1].params },
  };
  const reading = engine.refractionReading(glass, emitRays(presetSource)[1]);
  ok(reading !== null && reading.lateralShift > 0.1, 'glass preset angle produces measurable lateral shift');
  const mirrorPreset = PRESETS.find((preset) => preset.id === 'mirror');
  const mirror = {
    id: 'mirror-preset', kind: 'plane-mirror', position: { x: 0, y: 0 }, rotation: 0,
    params: { ...defaultParams('plane-mirror'), ...mirrorPreset.elements[1].params },
  };
  const longRay = { origin: { x: -5, y: 6.5 }, dir: { x: 1, y: 0 }, wavelength: 550, intensity: 1, depth: 0 };
  ok(mirror.params.L === 14 && intersect(mirror, longRay) !== null, 'plane-mirror preset keeps its intended 14 cm length');
}

// 18. 离轴成像、F 光源旋转及真实光屏命中判定
{
  const source = { id: 'off-axis', kind: 'point-source', position: { x: -20, y: 4 }, rotation: 0, params: { wavelength: 550 } };
  const lens = { id: 'lens-off-axis', kind: 'convex-lens', position: { x: 0, y: 0 }, rotation: 0, params: { f: 10, D: 12, n: 1.5 } };
  const marker = computeImages([source, lens]).find((image) => image.elementId === lens.id);
  ok(marker !== undefined && close(marker.point.x, 20) && close(marker.point.y, -4), 'thin lens image point includes off-axis height');

  const fSource = { id: 'f-off-axis', kind: 'f-source', position: { x: -16, y: 4 }, rotation: 0, params: { height: 4, wavelength: 550 } };
  const screen = { id: 'screen-good', kind: 'screen', position: { x: 16, y: -4 }, rotation: 0, params: { W: 10 } };
  const setup = [fSource, { ...lens, params: { f: 8, D: 12, n: 1.5 } }, screen];
  const image = computeFImage(setup);
  const traced = traceScene(setup);
  ok(image.visible && close(image.imageCenter.y, -4), 'F image center follows off-axis source height');
  ok(screenCapturesFImage(setup, traced.screenHitsBySource), 'aligned screen and actual hits capture off-axis F image');
  const fHits = traced.screenHitsBySource.get(screen.id)?.get(fSource.id) ?? [];
  ok(fHits.length === 5 * F_APERTURE_SAMPLES && new Set(fHits.map((hit) => hit.fPoint)).size === 5,
    'F capture trace keeps five distinct keypoint groups');
  const duplicateHits = Array.from({ length: 5 }, (_, i) => ({
      rayId: geometryRayId(fSource.id, 0),
      fPoint: 0,
      lensId: setup[1].id,
      point: fHits[i]?.point ?? { x: 16, y: -4 },
  }));
  const duplicateKeypointHits = new Map([
    [screen.id, new Map([[fSource.id, duplicateHits]])],
  ]);
  ok(!screenCapturesFImage(setup, duplicateKeypointHits),
    'five hits from one geometric ray cannot satisfy five F keypoints');

  const rotatedSource = { ...fSource, rotation: Math.PI / 6 };
  const rotatedLens = { ...setup[1], params: { f: 8, D: 16, n: 1.5 } };
  const rotatedSetup = [rotatedSource, rotatedLens, screen];
  const rotatedImage = computeFImage(rotatedSetup);
  ok(rotatedImage.visible && rotatedImage.imagePoints.some((point, i) =>
    !close(point.y, image.imagePoints[i].y) || !close(point.x, image.imagePoints[i].x)), 'F image geometry follows source rotation');
  const rotatedRays = emitRays(rotatedSource);
  ok(rotatedRays.every((ray) => close(Math.atan2(ray.dir.y, ray.dir.x), rotatedSource.rotation)),
    'F rays follow source rotation instead of lens rotation');

  const offscreen = { ...screen, id: 'screen-away', position: { x: 16, y: 20 } };
  const awaySetup = [fSource, setup[1], offscreen];
  ok(!screenCapturesFImage(awaySetup, traceScene(awaySetup).screenHitsBySource), 'off-axis screen cannot claim a sharp image');
  const tilted = { ...screen, id: 'screen-tilted', rotation: Math.PI / 4 };
  const tiltedSetup = [fSource, setup[1], tilted];
  ok(!screenCapturesFImage(tiltedSetup, traceScene(tiltedSetup).screenHitsBySource), 'rotated screen cannot claim a sharp image');
  ok(!screenCapturesFImage(setup, new Map()), 'theoretical image without actual screen hits is not captured');
  const foreignHits = new Map([['screen-good', new Map([['other-source', traced.screenHits.get('screen-good')]])]]);
  ok(!screenCapturesFImage(setup, foreignHits), 'hits from a different source cannot complete the F image task');

  const concave = { ...setup[1], kind: 'concave-lens', params: { f: -8, D: 12, n: 1.5 } };
  ok(!screenCapturesFImage([fSource, concave, screen], traceScene([fSource, concave, screen]).screenHitsBySource),
    'diverging lens cannot satisfy the real-image screen task');

  const shortFSource = {
    id: 'short-f', kind: 'f-source', position: { x: -4, y: 0 }, rotation: 0,
    params: { height: 0.5, wavelength: 0 },
  };
  const shortLens = {
    id: 'short-lens', kind: 'convex-lens', position: { x: 0, y: 0 }, rotation: 0,
    params: { f: 2, D: 1, n: 1.5 },
  };
  const shortScreen = {
    id: 'short-screen', kind: 'screen', position: { x: 4, y: 0 }, rotation: 0, params: { W: 4 },
  };
  const shortSetup = [shortFSource, shortLens, shortScreen];
  const shortTrace = traceScene(shortSetup);
  const shortHits = shortTrace.screenHitsBySource.get(shortScreen.id)?.get(shortFSource.id) ?? [];
  ok(shortHits.length === 30 * F_APERTURE_SAMPLES && new Set(shortHits.map((hit) => hit.rayId)).size === 5 * F_APERTURE_SAMPLES &&
    screenCapturesFImage(shortSetup, shortTrace.screenHitsBySource),
  'f=2, D=1, h=0.5 admits all five F keypoints and their white wavelengths');
}

// 实验记录须核对像面和光线通过的透镜。
{
  const lens = { id: 'l', kind: 'convex-lens', position: { x: 0, y: 0 }, rotation: 0, params: { f: 8, D: 4 } };
  const screen = { id: 'screen', kind: 'screen', position: { x: 16, y: 0 }, rotation: 0, params: { W: 10 } };
  const fan = { id: 's', kind: 'fan-source', position: { x: -16, y: 0 }, rotation: 0, params: { angle: 20, rays: 7, wavelength: 0 } };
  const captures = (src, target, opticalLens = lens) => {
    const elements = [src, opticalLens, target];
    return screenCapturesImage(elements, opticalLens, src, traceScene(elements).screenHitsBySource);
  };
  ok(captures(fan, screen), 'fan rays converge at the real image');
  ok(!captures(fan, { ...screen, position: { x: 8, y: 0 } }), 'light on a defocused screen is not a captured image');
  ok(!captures({ ...fan, params: { ...fan.params, rays: 3 } }, screen),
    'one central ray with six wavelengths does not establish fan convergence');
  const narrow = { ...lens, params: { f: 8, D: 1 } };
  const nearScreen = { ...screen, position: { x: imageDistance(8, 32), y: 0 } };
  const bypass = { ...fan, kind: 'point-source', position: { x: -32, y: 0.55 } };
  ok(!captures(bypass, nearScreen, narrow), 'a ray bypassing the lens cannot form an image');
  const smallF = { ...fan, kind: 'f-source', position: { x: -32, y: 0.3 }, params: { height: 0.5, wavelength: 550 } };
  ok(captures(smallF, nearScreen, narrow), 'a narrow lens still receives rays from every F object point');
}

// 光屏读数取自各物点的光束，遮光板应与其他元件共用求交逻辑。
{
  const source = { id: 'F', kind: 'f-source', position: { x: -16, y: 0 }, rotation: 0, params: { height: 4, wavelength: 0 } };
  const lens = { id: 'lens', kind: 'convex-lens', position: { x: 0, y: 0 }, rotation: 0, params: { f: 8, D: 4 } };
  const screen = { id: 'screen', kind: 'screen', position: { x: 16, y: 0 }, rotation: 0, params: { W: 10 } };
  const measure = (x, diameter = 4, boardY = 5, wavelength = 0) => {
    const board = { id: 'board', kind: 'blocker', position: { x: 0, y: boardY }, rotation: 0, params: { L: 4 } };
    const elements = [
      { ...source, params: { ...source.params, wavelength } }, { ...lens, params: { f: 8, D: diameter } },
      { ...screen, position: { x, y: 0 } }, board,
    ];
    return measureFScreen(elements, traceScene(elements).screenHitsBySource);
  };
  const focused = measure(16);
  ok(focused.pointCounts.every((n) => n === F_APERTURE_SAMPLES && n > 2) &&
    close(focused.spread, 0) && close(focused.brightness, 1), 'all five ray bundles converge at full brightness');
  ok(measure(12).spread > measure(14).spread && measure(14).spread > measure(15).spread &&
    close(measure(12).spread, measure(20).spread), 'continuous defocus is symmetric around the image plane');
  ok(close(measure(12, 2).spread * 2, measure(12).spread) && close(measure(16, 2).brightness, 0.5),
    'smaller aperture reduces both blur and transmitted light');
  for (const side of [2, -2]) {
    const half = measure(16, 4, side);
    ok(half.pointCounts.every((n) => n === F_APERTURE_SAMPLES / 2) && close(half.brightness, 0.5) &&
      half.outline.every((p, i) => close(p.y, focused.outline[i].y) && close(p.x, focused.outline[i].x)),
      'half coverage preserves the entire sharp image with half the light');
    ok(close(measure(16, 4, side, 550).brightness, half.brightness), 'white wavelength copies do not amplify brightness');
  }
  const dark = measure(16, 4, 0);
  ok(dark.outline === null && dark.brightness === 0, 'full coverage absorbs all rays at the lens plane');
  const board = { id: 'board', kind: 'blocker', position: { x: 8, y: 0 }, rotation: 0.1, params: { L: 6 } };
  ok(!traceScene([source, board, lens, screen]).screenHits.has(screen.id), 'a rotated downstream board absorbs rays');
  ok(decodeScenePayload(encodeScene([board]))?.elements[0].kind === 'blocker', 'sharing preserves the blocker');
}

// 19. 光屏光斑按集中度而非单纯命中数量判断
{
  const screen = { id: 'spot', kind: 'screen', position: { x: 0, y: 0 }, rotation: 0, params: { W: 10 } };
  const tight = [
    { rayId: 'a', point: { x: 0, y: -0.05 } },
    { rayId: 'b', point: { x: 0, y: 0 } },
    { rayId: 'c', point: { x: 0, y: 0.05 } },
    { rayId: 'a', point: { x: 0, y: -0.04 } }, // duplicate wavelength hit
  ];
  const tightStats = screenHitStatistics(screen, tight);
  const broadStats = screenHitStatistics(screen, [
    { rayId: 'a', point: { x: 0, y: -2 } },
    { rayId: 'b', point: { x: 0, y: 0 } },
    { rayId: 'c', point: { x: 0, y: 2 } },
  ]);
  ok(tightStats.focused && tightStats.uniqueCount === 3, 'tight multicolor hits form one concentrated spot');
  ok(!broadStats.focused && broadStats.uniqueCount === 3, 'many dispersed hits do not form a sharp spot');
  const idealConvergence = screenHitStatistics(screen, Array.from({ length: 5 }, (_, i) => ({
    rayId: `ray-${i}`, point: { x: 0, y: 1 },
  })));
  ok(idealConvergence.focused && idealConvergence.uniqueCount === 5,
    'distinct convergent rays remain focused when all hit the exact same point');
  const whiteSource = {
    id: 'white-parallel', kind: 'parallel-source', position: { x: -10, y: 0 }, rotation: 0,
    params: { wavelength: 0, rays: 5, spacing: 0.5, angle: 0 },
  };
  const focusLens = {
    id: 'focus-lens', kind: 'convex-lens', position: { x: 0, y: 0 }, rotation: 0,
    params: { f: 10, D: 6 },
  };
  const focusScreen = {
    id: 'focus-screen', kind: 'screen', position: { x: 10, y: 0 }, rotation: 0, params: { W: 10 },
  };
  const focusTrace = traceScene([whiteSource, focusLens, focusScreen]);
  const whiteHits = focusTrace.screenHits.get(focusScreen.id) ?? [];
  const whiteStats = screenHitStatistics(focusScreen, whiteHits);
  const whiteWavelengths = new Set(whiteHits.map((hit) => hit.wavelength));
  ok(whiteHits.length === 30 && new Set(whiteHits.map((hit) => hit.rayId)).size === 5 &&
    whiteWavelengths.size === 6 && whiteStats.focused && whiteStats.uniqueCount === 5,
  'white focused rays retain all wavelength hits but count each geometry ray once');
  ok(whiteHits.every((hit) => hit.rayId) &&
    new Set(whiteHits.map((hit) => hit.rayId)).size === 5,
  'screen render path retains each wavelength hit with its shared ray id');
  const dispersedStats = screenHitStatistics(focusScreen, Array.from({ length: 6 }, (_, i) => ({
    rayId: 'dispersed-ray',
    point: { x: 10, y: (i - 2.5) * 0.3 },
    wavelength: [400, 460, 520, 580, 640, 700][i],
  })));
  ok(dispersedStats.uniqueCount === 1 && !dispersedStats.focused && dispersedStats.spread > 0.5,
    'one geometric ray counts once while its wavelength spread remains measurable');
}

// 20. 色散有效波段和薄透镜大偏折斜率
{
  ok(close(refractiveIndex(10), refractiveIndex(380)), 'Cauchy model clamps wavelengths below visible range');
  ok(close(refractiveIndex(900), refractiveIndex(780)), 'Cauchy model clamps wavelengths above visible range');
  for (const kind of ['point-source', 'fan-source', 'parallel-source', 'f-source']) {
    const meta = engine.SOURCE_DEFS[kind].params.wavelength;
    ok(meta.max === 780, `${kind} wavelength upper bound matches visible range`);
  }
  ok(engine.SOURCE_DEFS['fan-source'].params.angle.max === 20, 'fan edge rays stay within 10 degrees');
  ok(engine.SOURCE_DEFS['parallel-source'].params.angle.min === -10 &&
    engine.SOURCE_DEFS['parallel-source'].params.angle.max === 10, 'parallel incidence angle is limited to 10 degrees');
  ok(MAX_PARAXIAL_ANGLE_DEG === 10 && MAX_PARAXIAL_MARGINAL_SLOPE === Math.tan(15 * Math.PI / 180),
    'paraxial angle and marginal slope limits use explicit 10/15 degree bounds');
  ok(ELEMENT_DEFS['convex-lens'].params.D.min === 1 && maxLensAperture(2) === 1 &&
    maxLensAperture(2) / (2 * 2) <= MAX_PARAXIAL_MARGINAL_SLOPE,
  'minimum focal length aperture respects the selected marginal slope');
  const rawParallel = {
    id: 'angle-limit', kind: 'parallel-source', position: { x: -10, y: 0 }, rotation: 0,
    params: { wavelength: 550, rays: 3, spacing: 0.5, angle: 90 },
  };
  const limitedRay = emitRays(rawParallel)[0];
  ok(close(Math.atan2(limitedRay.dir.y, limitedRay.dir.x), 10 * Math.PI / 180),
    'engine emission enforces the same parallel angle limit as the UI');
  const sanitizedAngle = sanitizeSceneData([
    { kind: 'parallel-source', pos: [-10, 0], rot: 0, params: { angle: 90 } },
    { kind: 'fan-source', pos: [-10, 1], rot: 0, params: { angle: 90 } },
  ]);
  ok(sanitizedAngle[0].params.angle === 10 && sanitizedAngle[1].params.angle === 20,
    'share parser clamps parallel and fan angles to their UI maxima');
  const reversePoint = {
    id: 'reverse-point', kind: 'point-source', position: { x: 5, y: 0 }, rotation: Math.PI,
    params: { wavelength: 550 },
  };
  const reverseTrace = traceScene([reversePoint, {
    id: 'direction-lens', kind: 'convex-lens', position: { x: 0, y: 0 }, rotation: 0,
    params: { f: 10, D: 6 },
  }]);
  ok(Math.atan2(
    reverseTrace.segments[0].b.y - reverseTrace.segments[0].a.y,
    reverseTrace.segments[0].b.x - reverseTrace.segments[0].a.x,
  ) > 170 * Math.PI / 180, 'point-source rotation is not silently clamped to the lens axis');
  const reverseParallel = emitRays({
    ...rawParallel, rotation: Math.PI, params: { ...rawParallel.params, angle: 0 },
  })[0];
  ok(reverseParallel.dir.x < -0.999, 'parallel-source rotation remains visible in emitted direction');

  const lens = { id: 'strong-lens', kind: 'convex-lens', position: { x: 0, y: 0 }, rotation: 0, params: { f: 2, D: 1, n: 1.5 } };
  const raySlope = Math.tan(8 * Math.PI / 180);
  const ray = { origin: { x: -10, y: 0.25 - 10 * raySlope }, dir: normalize({ x: 1, y: raySlope }), wavelength: 550, intensity: 1, depth: 0, rayId: 'marginal' };
  const hit = intersect(lens, ray);
  const result = propagate(lens, ray, hit);
  const out = result.rays[0].dir;
  ok(hit !== null && close(out.y / out.x, raySlope - hit.localPoint.y / 2),
    'strong lens uses slope transfer within the paraxial aperture and angle limits');
}

// 21. 分享版本、空场景、预设状态和总量边界
{
  const emptyCode = encodeScene([], [], 'free');
  const empty = decodeScenePayload(`#config=${emptyCode}`);
  ok(empty?.elements.length === 0 && empty.activePreset === 'free', 'empty free scene and active preset roundtrip');
  const legacy = Buffer.from(JSON.stringify([
    { kind: 'screen', pos: [1, 2], rot: 0, params: { W: 8 } },
  ])).toString('base64');
  ok(decodeScenePayload(legacy)?.elements.length === 1, 'legacy v1 array links remain supported');
  const unknownVersion = Buffer.from(JSON.stringify({ version: 3, elements: [] })).toString('base64');
  ok(decodeScenePayload(unknownVersion) === null, 'unknown scene version is rejected');

  const oversizedElements = Array.from({ length: MAX_SCENE_ELEMENTS + 5 }, (_, i) =>
    ({ kind: 'screen', pos: [i, 0], rot: 0, params: {} }));
  const boundedElements = sanitizeSceneData(oversizedElements);
  ok(boundedElements.length === MAX_SCENE_ELEMENTS, 'scene element count is bounded');
  const rawRecords = Array.from({ length: MAX_SCENE_RECORDS + 5 }, (_, i) => ({
    id: `record-${i}`, u: 10, v: 10, description: '观察'.repeat(300),
    receivable: true, observation: '观察'.repeat(600),
  }));
  const boundedRecords = sanitizeRecords(rawRecords);
  ok(boundedRecords.length === MAX_SCENE_RECORDS, 'record count is bounded');
  ok(boundedRecords[0].observation.length === MAX_OBSERVATION_LENGTH &&
    boundedRecords[0].description.length === 500, 'record text limits apply on encode and decode');
  const boundedCode = encodeScene([], rawRecords, 'free');
  ok(boundedCode.length <= MAX_SCENE_HASH_LENGTH, 'bounded unicode records stay below URL hash limit');
  ok(decodeScenePayload('a'.repeat(MAX_SCENE_HASH_LENGTH + 9)) === null, 'oversized URL payload is rejected before decoding');

  const rawVersion2 = Buffer.from(JSON.stringify({
    version: 2,
    elements: [],
    records: [{ id: 'long', u: 1, v: 2, description: 'd', receivable: true, observation: 'x'.repeat(1200) }],
  })).toString('base64');
  ok(decodeScenePayload(rawVersion2)?.records[0].observation.length === MAX_OBSERVATION_LENGTH,
    'legacy oversized observations are bounded during decode');
  const invalidElements = Buffer.from(JSON.stringify({
    version: 2,
    elements: [{ kind: 'unknown', pos: [0, 0], rot: 0, params: {} }],
  })).toString('base64');
  ok(decodeScenePayload(invalidElements) === null, 'nonempty scene with no valid elements is rejected');
  const safeObservation = sanitizeObservation(`${'x'.repeat(999)}😀z`);
  ok(safeObservation.length === 999 && !/[\uD800-\uDBFF]$/.test(safeObservation),
    'observation truncation does not split a surrogate pair');
  ok(sanitizeObservation('\ud800') === '\ufffd', 'unpaired surrogates are replaced before URL encoding');
  const unicodeCode = encodeScene([
    { id: '\ud800', kind: 'screen', position: { x: 0, y: 0 }, rotation: 0, params: { W: 10 } },
  ]);
  ok(decodeScenePayload(unicodeCode)?.elements[0].id === '\ufffd', 'malformed element ids cannot break scene encoding');
}

// 22. 历史栈支持 falsy 快照
{
  const h = new HistoryStack();
  h.push(0);
  ok(h.undo(1)?.value === 0 && h.canRedo, 'zero snapshot is undoable and creates redo state');
  ok(h.redo(2)?.value === 1 && h.canUndo, 'redo after zero restores current snapshot');
  h.push(false);
  ok(h.undo(true)?.value === false && h.canRedo, 'false snapshot is undoable');
  h.push('');
  ok(h.undo('current')?.value === '' && h.canRedo, 'empty string snapshot is undoable');
  const nullable = new HistoryStack();
  nullable.push(null);
  ok(nullable.undo('current')?.value === null, 'null snapshot remains distinguishable from empty history');
  nullable.push(undefined);
  ok(nullable.undo('current')?.value === undefined, 'undefined snapshot remains distinguishable from empty history');
}

function experiment(id) {
  return PRESETS.find((p) => p.id === id).elements.map((e, i) => ({
    id: 'item-' + i, kind: e.kind, params: { ...defaultParams(e.kind), ...e.params },
    position: { x: e.x, y: e.y }, rotation: (e.rotation ?? 0) * Math.PI / 180,
  }));
}

{
  const board = (x, y, L) => ({ id: 'opaque', kind: 'blocker', position: {x,y}, params: {L}, rotation: 0 });
  for (const id of ['concave-mirror','convex-mirror']) {
    const scene = experiment(id);
    const measure = (...args) => traceScene([...scene, board(...args)]).transmission;
    ok(measure(-6,0,10).obstruction === 'full', id + ' blocked without screen');
    ok(measure(-6.1,2.7,4).obstruction === 'partial', id + ' missing tip prevents complete outline');
    ok(measure(-6,10,4).brightness === 1, id + ' uncovered mirror');
  }
  const lens = experiment('half-lens').slice(0,2);
  const measure = (...args) => traceScene([...lens, board(...args)]).transmission;
  ok(measure(5,0,12).obstruction === 'full', 'after lens before image');
  ok(measure(18,0,12).brightness === 1, 'beyond real image');
  ok(measure(0,1,2).obstruction === null && close(measure(0,1,2).brightness, 0.5), 'half aperture without screen');
  ok(engine.edgeSpeed(0,500) === -360 && engine.edgeSpeed(500,500) === 360 &&
    engine.edgeSpeed(250,500) === 0 && engine.edgeSpeed(480,500) < 360, 'edge pan ramps up near either edge');
  const view = {scale: 1, cx:400, cy:300};
  const bounds = {x: 100, y: 200, w: 600, h: 200};
  ok(engine.fitView(view, bounds, true) === view, 'preserve fitting view');
  const fitted = engine.fitView(view, {x:-3600,y:-3700,w:8000,h:8000}, false);
  ok(fitted.cx === 400 && fitted.cy === 300 && engine.viewBox(fitted).h > 8000, 'fit full scene range');
}

for (const [kind,u,v] of [['concave-mirror',18,9], ['concave-mirror',12,12], ['concave-mirror',9,18],
  ['concave-mirror',6,null], ['concave-mirror',3,-6], ['convex-mirror',18,-4.5], ['convex-mirror',6,-3]]) {
  const [source, mirror] = experiment(kind);
  source.position.x = mirror.position.x - u;
  const image = computeFImage([source,mirror]);
  const [marker] = computeImages([source,mirror]);
  const reflected = traceScene([source,mirror]).segments.filter((seg) => seg.guide && seg.b.x < seg.a.x);
  const slope = (s) => (s.b.y - s.a.y)/(s.b.x - s.a.x);
  ok(reflected.length === 2, kind + ' two guide rays');
  if (v === null) {
    ok(!image.visible && !marker && close(slope(reflected[0]),slope(reflected[1])), 'mirror focal plane parallel rays');
  } else {
    ok(close(image.imageCenter.x,-v) && close(marker.point.x,mirror.position.x-v) && image.real === (v>0)
      && image.inverted === (v>0) && close(image.magnification,Math.abs(v/u)), kind + ' image side and scale u=' + u);
    ok(reflected.every((s) => close(s.a.y + (mirror.position.x - v - s.a.x)*slope(s), -3*v/u)), kind + ' guide lines meet at tip u=' + u);
  }
  const axial = { origin: { x:-30,y:0.3 }, dir: { x:1,y:0 }, depth:0, wavelength:550, intensity:1 };
  const hit = intersect(mirror, axial);
  const [out] = propagate(mirror, axial, hit).rays;
  ok(out.dir.x < 0 && Math.sign(out.dir.y) === -Math.sign(mirror.params.R) && !intersect(mirror, out),
    'exact arc has the right orientation and no opposite hemisphere');
}

{
  const [source, prism] = experiment('tir-prism');
  const trace = traceScene([source,prism]);
  const b = trace.boundaries.get(prism.id);
  ok(close(b.incident,45) && b.critical < 45 && b.transmitted===null, 'right prism TIR at 45 degrees');
  ok(trace.segments.length === 4 && close(ang(trace.segments.at(-1)),90), 'right prism turns beam 90 degrees');
  ok(decodeScene(encodeScene([source,prism]))[1].params.A === 90, 'right prism survives URL roundtrip');
}

for (const id of ['water-index','glass-index','tir']) {
  const [source,medium] = experiment(id);
  const n = medium.params.n;
  medium.rotation = 0.27;
  const C = Math.asin(1/n) * 180/Math.PI;
  for (const i of [0,10,20,30,40,C-0.01,C,C+0.01,50,60,85]) {
    engine.aimAtInterface(source,medium,i);
    const trace = traceScene([source,medium]);
    const b = trace.boundaries.get(medium.id);
    ok(close(b.incident,i) && b.inside === (id==='tir'), id + ' correct interface ' + i);
    if (id === 'tir') {
      ok(b.diameter && close(b.critical,C) && engine.distance(b.point,medium.position)<1e-6,'radial through center');
      ok(i>C ? b.transmitted===null && b.refracted===null && close(b.reflectance,1)
        : i===C ? b.refracted===90 : b.refracted<90, 'critical threshold ' + i);
      const exits = trace.segments.filter((s) => engine.distance(s.a,s.b)>150);
      ok(exits.length === (i<C ? 2 : 1), 'no propagating transmitted ray beyond critical angle');
    } else {
      ok(i===0 ? b.ratio===null && b.refracted===0 : close(b.ratio,n) && b.refracted < i, id + ' Snell ratio ' + i);
    }
  }
}

console.log(`\n引擎测试：${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);

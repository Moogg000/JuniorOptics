import { type BoundaryReading, type OpticalElement, localToWorld, worldToLocal, isSpherical, elementLabel } from '../engine/elements.js';
import { type Vec2, add, scale, sub, normalize, length, rotate, cross, dot, perp, lerp } from '../engine/vector.js';
import { computeFImage, focalLength } from '../engine/image.js';
import type { FTransmission } from '../engine/trace.js';
import type { Segment } from '../engine/ray.js';
import { toPx, drawFImage } from './sceneRenderer.js';

function node(tag: string, cls: string, attrs: Record<string, number | string>): SVGElement {
  const item = document.createElementNS('http://www.w3.org/2000/svg', tag);
  item.setAttribute('class', cls);
  for (const [k,v] of Object.entries(attrs)) item.setAttribute(k, String(v));
  return item;
}

function label(g: SVGElement, point: Vec2, caption: string, cls = ''): void {
  const { x, y } = toPx(point);
  const item = node('text', 'lab-label ' + cls, { x, y: y + 5, 'text-anchor': 'middle' });
  item.textContent = caption;
  g.append(item);
}

function line(g: SVGElement, a: Vec2, b: Vec2, cls: string): void {
  const p = toPx(a), q = toPx(b);
  g.append(node('line', cls, { x1: p.x, y1: p.y, x2: q.x, y2: q.y }));
}

function arrow(g: SVGElement, point: Vec2, dir: Vec2, cls = ''): void {
  const { x, y } = toPx(point);
  g.append(node('path', 'lab-arrow ' + cls, {
    transform: `translate(${x} ${y}) rotate(${-Math.atan2(dir.y, dir.x) * 180 / Math.PI})`,
    d: 'M 7 0 L -6 4 L -4 0 L -6 -4 Z',
  }));
}

export function drawBoundary(g: SVGElement, b: BoundaryReading, sample: OpticalElement): void {
  const { point, normal, incoming, transmitted, reflected } = b;
  const at = (dir: Vec2, dist: number) => add(point, scale(dir, dist));
  function angle(n: Vec2, d: Vec2, name: string, value: number, cls: string) {
    const sweep = Math.atan2(cross(n,d), dot(n,d));
    const a = toPx(at(n, 2)), end = toPx(at(d, 2));
    g.append(node('path', 'lab-angle ' + cls, {
      d: `M ${a.x} ${a.y} A 40 40 0 0 ${sweep > 0 ? 0 : 1} ${end.x} ${end.y}`,
    }));
    const pivot = Math.abs(sweep) < 1.15 ? Math.abs(sweep) + 0.39 : Math.abs(sweep) / 2;
    const anchor = at(rotate(n, Math.sign(sweep || 1) * pivot), 3.95);
    label(g, anchor, name + ' ' + value.toFixed(1) + '°', cls);
  }
  line(g, at(normal, -5.8), at(normal, 5.8), 'lab-normal');
  label(g, at(normal, sample.kind === 'semicircle' ? -6.6 : 6.6), '法线', 'normal');
  angle(normal, scale(incoming,-1), 'i', b.incident, 'incidence');
  if (transmitted) {
    angle(scale(normal, -1), transmitted, 'γ', b.refracted!, 'refraction');
    if (b.refracted === 90) line(g, point, at(transmitted, 13), 'grazing');
    arrow(g, at(transmitted, 4.7), transmitted);
  }
  arrow(g, at(incoming, -5.3), incoming);
  if (b.reflectance > 0) arrow(g, at(reflected, 5.3), reflected, 'bounce');
  const p = toPx(point);
  g.append(node('circle', 'lab-origin', { cx: p.x, cy: p.y, r: 4 }));
}

export function drawApparentDepth(g: SVGElement, b: BoundaryReading, tank: OpticalElement, segments: Segment[]): void {
  const { point, normal, incoming, transmitted } = b;
  const tangent = perp(normal);
  const acrossSurface = dot(incoming, tangent);
  // 只对从空气斜射入水面的光路作图。缸壁命中与垂直入射不显示本作图。
  if (b.inside || !transmitted || b.index <= 1 || Math.abs(acrossSurface) < 1e-6 ||
      Math.abs(worldToLocal(tank, point).y - tank.params.w / 2) > 1e-6) return;

  const underwater = segments.find(({ a, b: end }) => {
    const delta = sub(end, a);
    return length(sub(a, point)) < 1e-6 && dot(delta, transmitted) > 0 &&
      Math.abs(cross(delta, transmitted)) < 1e-6;
  });
  if (!underwater) return;

  const actual = lerp(point, underwater.b, 0.8);
  const offset = dot(sub(actual, point), tangent);
  // 倒看时，空气段是出射光。向水下延长，与物点所在的垂线相交得到视位置。
  const apparent = add(point, scale(incoming, offset / acrossSurface));
  const guide = node('g', 'apparent-depth', {
    role: 'img', 'aria-label': '水下物点的实际位置与较浅的视位置',
  });
  line(guide, point, apparent, 'virtual-line apparent-depth-extension');
  line(guide, actual, apparent, 'apparent-depth-reference');

  for (const [position, cls, caption, dy] of [
    [apparent, 'apparent', '视位置（看起来）', -7],
    [actual, 'actual', '真实位置', 17],
  ] as const) {
    const { x, y } = toPx(position);
    guide.append(node('circle', `depth-point ${cls}`, { cx: x, cy: y, r: 5 }));
    const left = apparent.x < point.x;
    const captionNode = node('text', `lab-label depth-label ${cls}`, {
      x: x + (left ? -9 : 9), y: y + dy, 'text-anchor': left ? 'end' : 'start',
    });
    captionNode.textContent = caption;
    guide.append(captionNode);
  }
  g.append(guide);
}

export function drawMirror(g: SVGGElement, mirror: OpticalElement, source: OpticalElement, segments: Segment[], transmission: FTransmission): void {
  if (!isSpherical(mirror.kind)) return;
  const result = computeFImage([source, mirror]);
  const f = focalLength(mirror);
  const at = (x: number, y: number) => localToWorld(mirror, { x, y });
  const origin = worldToLocal(mirror, source.position);
  const half = Math.min(mirror.params.D / 2, Math.abs(mirror.params.R));
  if (Math.abs(mirror.rotation) > 1e-6 || Math.abs(mirror.position.y) > 1e-6) {
    line(g, at(-40,0), at(40,0), 'lab-normal');
  }
  label(g, at(0, half + 1.45), elementLabel(mirror.kind));
  label(g, at(origin.x, origin.y + source.params.height / 2 + 1.35), '物', 'incidence');
  for (const d of (f > 0 ? [1,2] : [1])) {
    const p = toPx(at(-f*d,0));
    g.append(node('circle','lab-origin',{cx:p.x,cy:p.y,r:4}));
    label(g, at(-f*d - 0.55,-0.98), d === 1 ? 'F' : '2F', 'normal');
  }
  const top = result.visible && !transmission.obstruction ? add(result.imageCenter,result.imagePoints[1]) : null;
  const seen = new Set<string>();
  let extensions = 0;
  for (const seg of segments) {
    if (!seg.guide) continue;
    const k = [seg.a.x, seg.a.y, seg.b.x, seg.b.y].join(',');
    if (seen.has(k)) continue;
    seen.add(k);
    const delta = sub(seg.b, seg.a), dir = normalize(delta);
    const local = worldToLocal(mirror, seg.a);
    const outbound = Math.abs(Math.hypot(local.x + 2*f, local.y) - Math.abs(2*f)) < 1e-6;
    if (length(delta) > 1.1) arrow(g, add(seg.a,scale(dir, Math.min(length(delta)*0.55, outbound ? 6.8 : 9))),dir,'mirror');
    if (outbound && top && !result.real) {
      const cls = f > 0 ? 'virtual-line mirror-backtrace' : 'virtual-line';
      line(g, seg.a, at(top.x,top.y), cls);
      extensions++;
    }
  }
  if (!result.visible || transmission.obstruction) return;
  const points = result.imagePoints.map((offset) => localToWorld(mirror, add(result.imageCenter,offset)));
  const contour = node('g', result.real ? 'mirror-image real' : 'mirror-image virtual', {}) as SVGGElement;
  drawFImage(contour,points,transmission.brightness);
  g.append(contour);
  if (f > 0 && top && extensions >= 2) {
    const p = toPx(at(top.x, top.y));
    g.append(node('circle', 'mirror-backtrace-point', { cx: p.x, cy: p.y, r: 4.5 }));
    label(g, at(top.x, top.y + 1.15), '反向延长线交点', 'backtrace');
  }
  label(g, at(result.imageCenter.x, Math.min(-2.2, result.imageCenter.y - source.params.height * result.magnification / 2 - 1.4)),
    result.real ? '实像' : '虚像', 'refraction');
}

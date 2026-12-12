/** 场景状态与 URL hash 序列化 */
import { ELEMENT_DEFS, SOURCE_DEFS } from './elements.js';
import type { ElementKind, ElementParams, OpticalElement } from './elements.js';

export interface SceneElementData {
  kind: ElementKind;
  pos: [number, number];
  rot: number;
  params: ElementParams;
}

const KNOWN_KINDS: ReadonlySet<string> = new Set([
  ...Object.keys(ELEMENT_DEFS),
  ...Object.keys(SOURCE_DEFS),
]);

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

/**
 * 过滤无效场景条目。旧版本或损坏的链接可能包含未知元件类型、
 * 非数字坐标或缺失参数；若不丢弃，加载后元件节点为空、画布一片空白。
 */
export function sanitizeSceneData(data: unknown): SceneElementData[] {
  if (!Array.isArray(data)) return [];
  const out: SceneElementData[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const kind = rec.kind;
    if (typeof kind !== 'string' || !KNOWN_KINDS.has(kind)) continue;
    const pos = rec.pos;
    if (!Array.isArray(pos) || pos.length < 2) continue;
    if (!isFiniteNumber(pos[0]) || !isFiniteNumber(pos[1])) continue;
    const rot = isFiniteNumber(rec.rot) ? rec.rot : 0;
    const rawParams = rec.params;
    const params: ElementParams = {};
    if (rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams)) {
      for (const [k, v] of Object.entries(rawParams as Record<string, unknown>)) {
        if (isFiniteNumber(v)) params[k] = v;
      }
    }
    out.push({ kind: kind as ElementKind, pos: [pos[0], pos[1]], rot, params });
  }
  return out;
}

let counter = 0;
export function nextId(): string {
  counter += 1;
  return `el-${Date.now().toString(36)}-${counter}`;
}

const round = (n: number, digits = 3): number => {
  const p = Math.pow(10, digits);
  return Math.round(n * p) / p;
};

export function serializeScene(elements: OpticalElement[]): string {
  const data: SceneElementData[] = elements.map((e) => ({
    kind: e.kind,
    pos: [round(e.position.x), round(e.position.y)],
    rot: round(e.rotation, 4),
    params: Object.fromEntries(
      Object.entries(e.params).map(([k, v]) => [k, round(v, 4)]),
    ),
  }));
  return JSON.stringify(data);
}

export function encodeScene(elements: OpticalElement[]): string {
  const json = serializeScene(elements);
  const b64 = btoa(unescape(encodeURIComponent(json)));
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeScene(hash: string): SceneElementData[] | null {
  try {
    let b64 = hash.replace(/^#?config=/, '').replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    const json = decodeURIComponent(escape(atob(b64)));
    const data = JSON.parse(json);
    if (!Array.isArray(data)) return null;
    return sanitizeSceneData(data);
  } catch {
    return null;
  }
}

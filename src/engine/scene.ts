/** 场景状态与 URL hash 序列化 */
import { ELEMENT_DEFS, SOURCE_DEFS } from './elements.js';
import type { ElementKind, ElementParams, OpticalElement } from './elements.js';

export interface SceneElementData {
  id?: string;
  kind: ElementKind;
  pos: [number, number];
  rot: number;
  params: ElementParams;
}

/** 分享数据格式。v1 曾直接序列化数组；v2 用对象包裹以便安全扩展。 */
export interface ExperimentRecord {
  id: string; u: number; v: number | null; description: string; receivable: boolean; observation: string;
}
export interface ScenePayload { version: 2; elements: SceneElementData[]; records?: ExperimentRecord[]; }

const KNOWN_KINDS: ReadonlySet<string> = new Set([
  ...Object.keys(ELEMENT_DEFS),
  ...Object.keys(SOURCE_DEFS),
]);

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

export const POSITION_LIMIT = 200;
export const RECORD_VALUE_LIMIT = 10000;

const clamp = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

/** CSV 单元格公式注入防护：引号前转义，以及首部空白后的公式前缀加单引号。 */
export function escapeCsvCell(value: unknown): string {
  let text = String(value);
  if (/^[\t\r\n\u000b\u000c]/.test(text) ||
      /^\s*[=+\-@]/u.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const normalizeRotation = (rot: number): number => {
  const twoPi = Math.PI * 2;
  let out = rot % twoPi;
  if (out > Math.PI) out -= twoPi;
  if (out < -Math.PI) out += twoPi;
  return out;
};

/**
 * 过滤无效场景条目。旧版本或损坏的链接可能包含未知元件类型、
 * 非数字坐标或缺失参数；若不丢弃，加载后元件节点为空、画布一片空白。
 */
export function sanitizeSceneData(data: unknown): SceneElementData[] {
  if (!Array.isArray(data)) return [];
  const out: SceneElementData[] = [];
  const usedIds = new Set<string>();
  let fallbackIndex = 0;
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const kind = rec.kind;
    if (typeof kind !== 'string' || !KNOWN_KINDS.has(kind)) continue;
    const pos = rec.pos;
    if (!Array.isArray(pos) || pos.length < 2) continue;
    if (!isFiniteNumber(pos[0]) || !isFiniteNumber(pos[1])) continue;
    const rot = normalizeRotation(isFiniteNumber(rec.rot) ? rec.rot : 0);
    const rawParams = rec.params;
    const elementKind = kind as ElementKind;
    const sourceKind = elementKind === 'point-source' || elementKind === 'fan-source' ||
      elementKind === 'parallel-source' || elementKind === 'f-source';
    const defs = sourceKind
      ? SOURCE_DEFS[elementKind as keyof typeof SOURCE_DEFS]
      : ELEMENT_DEFS[elementKind as keyof typeof ELEMENT_DEFS];
    const params: ElementParams = { ...defs.defaults };
    const raw = rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams)
      ? rawParams as Record<string, unknown>
      : {};
    for (const [key, meta] of Object.entries(defs.params)) {
      const candidate = isFiniteNumber(raw[key]) ? raw[key] : defs.defaults[key];
      if (candidate !== undefined) params[key] = clamp(candidate, meta.min, meta.max);
    }
    if (elementKind === 'glass-block') {
      const candidate = isFiniteNumber(raw.n) ? raw.n : defs.defaults.n;
      params.n = clamp(candidate, 1, 2.2);
    }
    if (elementKind === 'convex-lens' || elementKind === 'plano-convex') {
      params.f = Math.abs(params.f) || defs.defaults.f;
    }
    if (elementKind === 'concave-lens' || elementKind === 'plano-concave') {
      params.f = -Math.abs(params.f || defs.defaults.f);
    }
    let id = typeof rec.id === 'string' && rec.id.length > 0 && rec.id.length <= 100
      ? rec.id
      : undefined;
    if (id && usedIds.has(id)) id = undefined;
    if (!id) {
      do {
        fallbackIndex += 1;
        id = `el-safe-${fallbackIndex}`;
      } while (usedIds.has(id));
    }
    usedIds.add(id);
    out.push({
      id,
      kind: elementKind,
      pos: [
        clamp(pos[0], -POSITION_LIMIT, POSITION_LIMIT),
        clamp(pos[1], -POSITION_LIMIT, POSITION_LIMIT),
      ],
      rot,
      params,
    });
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

export function sceneData(elements: OpticalElement[]): SceneElementData[] {
  return elements.map((e) => ({
    id: e.id,
    kind: e.kind,
    pos: [round(e.position.x), round(e.position.y)],
    rot: round(e.rotation, 4),
    params: Object.fromEntries(
      Object.entries(e.params).map(([k, v]) => [k, round(v, 4)]),
    ),
  }));
}

export function serializeScene(elements: OpticalElement[], records: ExperimentRecord[] = []): string {
  return JSON.stringify({ version: 2, elements: sceneData(elements), records } satisfies ScenePayload);
}

export function encodeScene(elements: OpticalElement[], records: ExperimentRecord[] = []): string {
  const json = serializeScene(elements, records);
  const b64 = btoa(unescape(encodeURIComponent(json)));
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeScenePayload(hash: string): ScenePayload | null {
  try {
    let b64 = hash.replace(/^#?config=/, '').replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    const json = decodeURIComponent(escape(atob(b64)));
    const raw = JSON.parse(json) as unknown;
    const data = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? (raw as Record<string, unknown>).elements : null);
    if (!Array.isArray(data)) return null;
    const rawRecords = !Array.isArray(raw) && raw && typeof raw === 'object' ? (raw as Record<string, unknown>).records : [];
    const usedRecordIds = new Set<string>();
    let recordFallbackIndex = 0;
    const records: ExperimentRecord[] = Array.isArray(rawRecords)
      ? rawRecords.flatMap((r): ExperimentRecord[] => {
          if (!r || typeof r !== 'object') return [];
          const rec = r as Record<string, unknown>;
          if (typeof rec.id !== 'string' || rec.id.length === 0 ||
              !isFiniteNumber(rec.u) || (rec.v !== null && !isFiniteNumber(rec.v)) ||
              typeof rec.description !== 'string' || typeof rec.receivable !== 'boolean' ||
              typeof rec.observation !== 'string') return [];
          let recordId = rec.id.slice(0, 100);
          if (usedRecordIds.has(recordId)) {
            do {
              recordFallbackIndex += 1;
              recordId = `r-safe-${recordFallbackIndex}`;
            } while (usedRecordIds.has(recordId));
          }
          usedRecordIds.add(recordId);
          return [{
            id: recordId,
            u: Math.max(-RECORD_VALUE_LIMIT, Math.min(RECORD_VALUE_LIMIT, rec.u)),
            v: rec.v === null
              ? null
              : Math.max(-RECORD_VALUE_LIMIT, Math.min(RECORD_VALUE_LIMIT, rec.v as number)),
            description: rec.description.slice(0, 500),
            receivable: rec.receivable,
            observation: rec.observation.slice(0, 1000),
          }];
        })
      : [];
    return { version: 2, elements: sanitizeSceneData(data), records };
  } catch {
    return null;
  }
}

/** Compatibility API retained for callers of the v1 decoder. */
export function decodeScene(hash: string): SceneElementData[] | null {
  return decodeScenePayload(hash)?.elements ?? null;
}

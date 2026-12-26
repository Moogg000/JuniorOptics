/** 场景状态与 URL hash 序列化 */
import { ELEMENT_DEFS, SOURCE_DEFS, maxLensAperture } from './elements.js';
import type { ElementKind, ElementParams, OpticalElement } from './elements.js';
import type { Vec2 } from './vector.js';

export interface SceneElementData {
  id?: string;
  kind: ElementKind;
  pos: [number, number];
  rot: number;
  params: ElementParams;
}

/** 分享数据格式。v1 曾直接序列化数组；v2 用对象包裹以便安全扩展。 */
interface RecordBase {
  id: string; description: string; observation: string;
}
export interface ImageRecord extends RecordBase {
  kind?: 'image'; obstructed?: boolean; u: number; v: number | null; receivable: boolean;
}
export interface AngleRecord extends RecordBase {
  kind: 'angle'; incident: number; refracted: number | null; ratio: number | null;
}
export type ExperimentRecord = ImageRecord | AngleRecord;
export interface ScenePayload {
  version: 2;
  elements: SceneElementData[];
  records?: ExperimentRecord[];
  activePreset?: string;
}

const KNOWN_KINDS: ReadonlySet<string> = new Set([
  ...Object.keys(ELEMENT_DEFS),
  ...Object.keys(SOURCE_DEFS),
]);

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

export const POSITION_LIMIT = 200;
export const RECORD_VALUE_LIMIT = 10000;
export const MAX_SCENE_ELEMENTS = 128;
export const MAX_SCENE_RECORDS = 20;
export const MAX_OBSERVATION_LENGTH = 1000;
export const MAX_DESCRIPTION_LENGTH = 500;
export const MAX_SCENE_HASH_LENGTH = 250_000;

const clamp = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

export function positionWithinBounds(position: Vec2): boolean {
  return Number.isFinite(position.x) && Number.isFinite(position.y) &&
    Math.abs(position.x) <= POSITION_LIMIT && Math.abs(position.y) <= POSITION_LIMIT;
}

export function constrainScenePosition(position: Vec2): Vec2 {
  return {
    x: clamp(position.x, -POSITION_LIMIT, POSITION_LIMIT),
    y: clamp(position.y, -POSITION_LIMIT, POSITION_LIMIT),
  };
}

function cleanText(value: string, limit: number): string {
  let out = '';
  for (let i = 0; i < value.length && out.length < limit; i++) {
    const code = value.charCodeAt(i);
    let char = value[i];
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        char += value[++i];
      } else {
        char = '\ufffd';
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      char = '\ufffd';
    } else if (code <= 0x1f || code === 0x7f) {
      char = ' ';
    }
    if (out.length + char.length > limit) break;
    out += char;
  }
  return out;
}

export const sanitizeObservation = (value: string): string =>
  cleanText(value, MAX_OBSERVATION_LENGTH);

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
  for (const item of data.slice(0, MAX_SCENE_ELEMENTS)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const kind = rec.kind;
    if (typeof kind !== 'string' || !KNOWN_KINDS.has(kind)) continue;
    const pos = rec.pos;
    if (!Array.isArray(pos) || pos.length < 2) continue;
    if (!isFiniteNumber(pos[0]) || !isFiniteNumber(pos[1])) continue;
    // 旧版工作台允许将元件拖出当前边界，导入时逐个限制坐标。
    const position = constrainScenePosition({ x: pos[0], y: pos[1] });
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
    if (sourceKind && params.wavelength !== undefined && params.wavelength > 0) {
      params.wavelength = clamp(params.wavelength, 380, 780);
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
    if (elementKind === 'convex-lens' || elementKind === 'concave-lens' ||
        elementKind === 'plano-convex' || elementKind === 'plano-concave') {
      params.D = Math.min(params.D ?? 6, maxLensAperture(params.f ?? 10));
    }
    let id = typeof rec.id === 'string' && rec.id.length > 0 && rec.id.length <= 100
      ? cleanText(rec.id, 100)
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
      pos: [position.x, position.y],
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
  return elements.slice(0, MAX_SCENE_ELEMENTS).map((e) => {
    if (!positionWithinBounds(e.position)) {
      throw new RangeError(`元件位置必须位于 ±${POSITION_LIMIT} cm 范围内`);
    }
    return {
      id: cleanText(e.id, 100),
      kind: e.kind,
      pos: [round(e.position.x, 12), round(e.position.y, 12)],
      rot: round(e.rotation, 12),
      params: Object.fromEntries(
        Object.entries(e.params).map(([k, v]) => [k, round(v, 4)]),
      ),
    };
  });
}

export function sanitizeRecords(data: unknown): ExperimentRecord[] {
  if (!Array.isArray(data)) return [];
  const out: ExperimentRecord[] = [];
  const usedIds = new Set<string>();
  let fallbackIndex = 0;
  for (const item of data.slice(0, MAX_SCENE_RECORDS)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== 'string' || rec.id.length === 0 ||
        typeof rec.description !== 'string' ||
        typeof rec.observation !== 'string') continue;
    let id = cleanText(rec.id, 100);
    if (usedIds.has(id)) {
      do {
        fallbackIndex += 1;
        id = `r-safe-${fallbackIndex}`;
      } while (usedIds.has(id));
    }
    if (rec.kind === 'angle') {
      if (!isFiniteNumber(rec.incident) || (rec.refracted !== null && !isFiniteNumber(rec.refracted)) ||
        (rec.ratio !== null && !isFiniteNumber(rec.ratio))) continue;
      usedIds.add(id);
      out.push({ kind: 'angle', id, incident: clamp(rec.incident, 0, 90),
        refracted: rec.refracted === null ? null : clamp(rec.refracted, 0, 90),
        ratio: rec.ratio === null ? null : clamp(rec.ratio, 0, 10),
        description: cleanText(rec.description, MAX_DESCRIPTION_LENGTH), observation: sanitizeObservation(rec.observation) });
      continue;
    }
    if (!isFiniteNumber(rec.u) || (rec.v !== null && !isFiniteNumber(rec.v)) || typeof rec.receivable !== 'boolean') continue;
    usedIds.add(id);
    out.push({
      id,
      u: clamp(rec.u, -RECORD_VALUE_LIMIT, RECORD_VALUE_LIMIT),
      // 物距受工作台范围约束，接近焦点时的有限像距可以任意大。
      v: rec.v,
      ...(rec.obstructed === true ? { obstructed: true } : {}),
      description: cleanText(rec.description, MAX_DESCRIPTION_LENGTH),
      receivable: rec.receivable,
      observation: sanitizeObservation(rec.observation),
    });
  }
  return out;
}

export function serializeScene(
  elements: OpticalElement[],
  records: ExperimentRecord[] = [],
  activePreset = 'lens',
): string {
  const payload: ScenePayload = {
    version: 2,
    elements: sceneData(elements),
    records: sanitizeRecords(records),
    activePreset: activePreset.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40),
  };
  return JSON.stringify(payload);
}

export function encodeScene(elements: OpticalElement[], records: ExperimentRecord[] = [], activePreset = 'lens'): string {
  const json = serializeScene(elements, records, activePreset);
  const b64 = btoa(unescape(encodeURIComponent(json)));
  const encoded = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  if (encoded.length > MAX_SCENE_HASH_LENGTH) throw new RangeError('场景分享数据超过大小上限');
  return encoded;
}

export function decodeScenePayload(hash: string): ScenePayload | null {
  try {
    if (hash.length > MAX_SCENE_HASH_LENGTH + 8) return null;
    let b64 = hash.replace(/^#?config=/, '').replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    const json = decodeURIComponent(escape(atob(b64)));
    const raw = JSON.parse(json) as unknown;
    const isLegacyArray = Array.isArray(raw);
    const payload = raw && typeof raw === 'object' && !isLegacyArray
      ? raw as Record<string, unknown>
      : null;
    if (!isLegacyArray && (!payload || payload.version !== 2)) return null;
    const data = isLegacyArray ? raw : payload?.elements;
    if (!Array.isArray(data)) return null;
    const elements = sanitizeSceneData(data);
    if (data.length > 0 && elements.length === 0) return null;
    const records = sanitizeRecords(payload?.records);
    const activePreset = typeof payload?.activePreset === 'string' && payload.activePreset.length <= 40
      ? payload.activePreset
      : undefined;
    return { version: 2, elements, records, activePreset };
  } catch {
    return null;
  }
}

/** Compatibility API retained for callers of the v1 decoder. */
export function decodeScene(hash: string): SceneElementData[] | null {
  return decodeScenePayload(hash)?.elements ?? null;
}

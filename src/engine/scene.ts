/** 场景状态与 URL hash 序列化 */
import type { ElementKind, ElementParams, OpticalElement } from './elements.js';

export interface SceneElementData {
  kind: ElementKind;
  pos: [number, number];
  rot: number;
  params: ElementParams;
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
    return data as SceneElementData[];
  } catch {
    return null;
  }
}
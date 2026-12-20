import type { ElementKind } from './elements.js';

export interface Preset { id: string; title: string; goal: string; hint: string; elements: Array<{ kind: ElementKind; x: number; y: number; params?: Record<string, number> }>; }
export const PRESETS: Preset[] = [
  // f=8、u=v=16：保持 2f 成像，同时给默认视野左右各留出 4 cm 余白。
  { id: 'lens', title: '凸透镜成像', goal: '将 F 光源置于 u = 2f，并把光屏移到清晰像面。', hint: '拖动 F 与光屏，靠近 2f 会自动吸附。', elements: [{ kind: 'f-source', x: -16, y: 0, params: { height: 4, wavelength: 0 } }, { kind: 'convex-lens', x: 0, y: 0, params: { f: 8, D: 10, n: 1.5 } }, { kind: 'screen', x: 16, y: 0, params: { W: 10 } }] },
  { id: 'lens-laws', title: '五种成像规律', goal: '依次比较物距大于 2f、等于 2f、介于 f 与 2f、等于 f、小于 f 时的成像结果。', hint: '在任务卡中切换五种物距，观察大小、方向和虚实的变化。', elements: [{ kind: 'f-source', x: -16, y: 0, params: { height: 4, wavelength: 0 } }, { kind: 'convex-lens', x: 0, y: 0, params: { f: 8, D: 10, n: 1.5 } }, { kind: 'screen', x: 16, y: 0, params: { W: 10 } }] },
  { id: 'mirror', title: '平面镜成像', goal: '观察物和像关于镜面等距、等大且正立。', hint: '移动点光源并观察虚像标记。', elements: [{ kind: 'point-source', x: -12, y: 3, params: { wavelength: 550 } }, { kind: 'plane-mirror', x: 0, y: 0, params: { L: 14 } }] },
  { id: 'glass', title: '玻璃砖侧移', goal: '验证出射光线与入射光线平行并存在侧移。', hint: '选择玻璃砖查看计算读数。', elements: [{ kind: 'parallel-source', x: -18, y: 0, params: { wavelength: 550, rays: 3, spacing: 1, angle: 10 } }, { kind: 'glass-block', x: 0, y: 0, params: { n: 1.5, t: 5, w: 12 } }] },
  { id: 'prism', title: '三棱镜色散', goal: '比较红光和紫光的偏折大小。', hint: '使用白光平行光源观察分光。', elements: [{ kind: 'parallel-source', x: -18, y: 0, params: { wavelength: 0, rays: 5, spacing: 1, angle: 0 } }, { kind: 'prism', x: 0, y: 0, params: { A: 60, H: 7 } }] },
  { id: 'free', title: '自由探索', goal: '自由组合元件，建立自己的光路。', hint: '从工具库选择元件后，在画布中放置。', elements: [] },
  {
    id: 'half-lens', title: '半遮挡实验',
    goal: '遮住凸透镜的上半片，光屏上的 F 像会怎样？',
    hint: '拖动遮光板，比较像的完整性和亮度。',
    elements: [
      { kind: 'f-source', x: -16, y: 0, params: { height: 4, wavelength: 0 } },
      { kind: 'convex-lens', x: 0, y: 0, params: { f: 8, D: 4 } },
      { kind: 'screen', x: 16, y: 0, params: { W: 10 } },
      { kind: 'blocker', x: 0, y: 5, params: { L: 4 } },
    ],
  },
];

# 几何光学实验室（JuniorOptics）

> 面向初中物理的网页光学实验室：把透镜、镜面、棱镜、光源拖到工作台，光路实时重算，并同步显示公式代入过程与成像结论。

- 在线体验：<https://moogg000.github.io/JuniorOptics/>
- 参赛项目：2026 光学大师挑战赛 · 几何光学演示

## 功能

- **工作台拖放**：从左侧工具库添加元件，拖拽移动、旋转，自动吸附主光轴（15° 旋转吸附，Shift 微调）
- **实时光路**：点光源 / 扇形光源 / 平行光源，反射、折射、色散统一追迹
- **元件**：凸透镜、凹透镜、平凸/平凹透镜、平面镜、凹面镜、凸面镜、玻璃砖、三棱镜、光屏
- **教学标注**：焦点 F 与 2F、物距 u / 像距 v、放大率 |m|、实像 / 虚像、虚像反向延长虚线
- **参数面板**：焦距、口径、折射率、光源颜色 / 光线数等实时可调，滑块变化立刻反映到光路与计算过程
- **场景分享**：一键复制场景链接，URL 中编码完整场景，发给老师即可还原
- **初中表述**：成像性质按初中口径给出（如「倒立、缩小的实像」），不超纲

## 技术栈

| 层 | 选择 |
| --- | --- |
| 源码 | TypeScript |
| 构建 | Vite |
| 渲染 | 原生 SVG（DOM） |
| 光学引擎 | 纯 TS 模块，不依赖 DOM，可独立测试 |
| UI | 原生 TS + CSS，无框架、无 UI 库 |
| 测试 | `node:test` + esbuild 打包引擎后断言 |
| 部署 | GitHub Pages + GitHub Actions |

## 本地运行

前置要求：Node.js 18+（推荐 20+）。

```bash
npm install      # 安装依赖
npm run dev      # 本地开发服务器
npm run build    # 构建到 dist/
npm run preview  # 预览生产构建
npm test         # 引擎回归测试
```

## 部署

推送至 `main` 分支后，GitHub Actions 自动执行 `npm ci → npm run build` 并发布到 GitHub Pages。

仓库设置：`Settings → Pages → Source` 选择 **GitHub Actions**。

注意：站点位于仓库子路径下，`vite.config.ts` 中的 `base` 必须保持为 `/JuniorOptics/`，否则 JS/CSS 会 404。

## 项目结构

```
/
├─ index.html
├─ vite.config.ts
├─ src/
│  ├─ main.ts                # 入口：状态管理与交互
│  ├─ engine/                # 光学引擎（纯 TS，无 DOM）
│  │  ├─ vector.ts           # 向量数学
│  │  ├─ ray.ts              # 射线与求交结果
│  │  ├─ elements.ts         # 元件模型：求交与传播
│  │  ├─ trace.ts            # 光路追迹主循环
│  │  ├─ dispersion.ts       # Cauchy 色散
│  │  ├─ image.ts            # 像点计算与成像性质
│  │  └─ scene.ts            # 场景 ↔ URL hash
│  ├─ render/                # SVG 渲染层
│  ├─ ui/                    # 工具库与参数 / 计算面板
│  └─ style.css
├─ tests/run-tests.mjs       # 引擎回归测试
└─ .github/workflows/deploy.yml
```

## 测试覆盖

`npm test` 当前覆盖：反射定律、斯涅尔折射、全反射、薄透镜公式与成像性质、色散顺序、光源光线语义，以及凸透镜成像、凹透镜虚焦点等追迹场景。

## 说明

界面文案遵循初中物理口径：折射只给入射角 / 折射角读数与定性结论，成像公式按初中表述给出；球面镜成像公式放在"拓展"折叠内，默认收起。

import { test, expect } from '@playwright/test';

function sceneCode(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload)).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

test.beforeEach(async ({ page }) => {
  await page.goto('/#lab');
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('#workbench')).toBeVisible();
});

test('工具库折叠、标签页和快捷键帮助可用', async ({ page }) => {
  const firstGroup = page.locator('.tool-group').first();
  await expect(firstGroup.locator('li').first()).toHaveText('凸透镜');
  await firstGroup.locator('.tool-group-toggle').click();
  await expect(firstGroup.locator('ul')).toBeHidden();
  await page.getByRole('tab', { name: '成像' }).click();
  await expect(page.locator('#tab-image')).toBeVisible();
  await page.keyboard.press('?');
  await expect(page.locator('#shortcut-dialog')).toBeVisible();
});

test('预设、分享链接、F 光源吸附及记录流程', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.getByRole('button', { name: '凸透镜成像' }).click();
  await expect(page.locator('#task-card')).toContainText('u = 2f');
  await expect(page.locator('#screen-hits .screen-f-image')).toBeVisible();
  const screenHits = page.locator('#screen-hits .screen-hit');
  await expect(screenHits).toHaveCount(5);
  expect(new Set(await screenHits.evaluateAll((nodes) =>
    nodes.map((node) => (node as SVGElement).dataset.rayId))).size).toBe(5);
  expect(await screenHits.evaluateAll((nodes) =>
    nodes.every((node) => (node as SVGCircleElement).dataset.whiteLight === 'true' &&
      (node as SVGCircleElement).style.fill === 'rgb(255, 255, 255)'))).toBe(true);
  await page.locator('#elements .element-f-source').click({ force: true });
  await page.getByRole('tab', { name: '推导' }).click();
  await expect(page.locator('#calc')).toContainText('白光（多个代表波长）');
  await page.getByRole('tab', { name: '成像' }).click();
  await expect(page.locator('#screen-view-svg .sv-f.sv-captured')).toHaveCount(1);
  await expect(page.locator('#screen-view-info')).toContainText('屏上实像清晰');
  await page.getByRole('tab', { name: '记录' }).click();
  await page.getByRole('button', { name: '记录当前' }).click();
  expect(errors).toEqual([]);
  await expect(page.locator('.record')).toHaveCount(1);
  await page.locator('#copy-link').click();
  await expect(page).toHaveURL(/#config=/);
});

test('默认、F 成像与棱镜场景保持视觉基准', async ({ page }) => {
  await expect(page).toHaveScreenshot('default.png', { fullPage: true, animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.05 });
  await page.getByRole('button', { name: '凸透镜成像' }).click();
  await expect(page).toHaveScreenshot('f-image.png', { fullPage: true, animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.05 });
  await page.getByRole('button', { name: '三棱镜色散' }).click();
  await expect(page).toHaveScreenshot('prism.png', { fullPage: true, animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.05 });
});

test('工具库按钮支持键盘 Enter/Space 放置模式', async ({ page }) => {
  const convex = page.getByRole('button', { name: '凸透镜', exact: true });
  await convex.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#snap-hint')).toContainText('放置模式');
  await page.keyboard.press('Escape');
  await convex.focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#snap-hint')).toContainText('放置模式');
});

test('工作台支持自由放置元件并在靠近主光轴时吸附', async ({ page }) => {
  await page.locator('#tool-list .tool-group-toggle').last().click();
  const screenTool = page.locator('#tool-list button[data-tool="screen"]');
  const workbench = page.locator('#workbench');
  const ghost = page.locator('#ghost .element-screen');
  const selected = page.locator('#elements .element-screen.selected');

  for (const { y, position } of [
    { y: 150, position: /^translate\([\d.]+ (149|150)\.\d+\)/ },
    { y: 295, position: /^translate\([\d.]+ 300\.00\)/ },
  ]) {
    await screenTool.click();
    const point = await workbench.evaluate((svg, y) => {
      const { x, y: clientY } = new DOMPoint(550, y).matrixTransform((svg as SVGSVGElement).getScreenCTM()!);
      return { x, y: clientY };
    }, y);
    await page.mouse.move(point.x, point.y);
    await expect(ghost).toHaveAttribute('transform', position);
    await page.mouse.click(point.x, point.y);
    await expect(selected).toHaveAttribute('transform', position);
  }
});

test('五种成像规律实验可以切换物距并显示教学结论', async ({ page }) => {
  await page.getByRole('button', { name: '五种成像规律' }).click();
  await expect(page.locator('#task-card [data-law]')).toHaveCount(5);
  await page.locator('#task-card [data-law="0"]').click();
  await expect(page.locator('#task-card .law-table tr.active')).toContainText('u > 2f');
  await page.getByRole('tab', { name: '成像' }).click();
  await expect(page.locator('.sv-properties strong')).toHaveText(['倒立', '缩小', '实像']);
  await page.locator('#task-card [data-law="4"]').click();
  await expect(page.locator('#task-card .law-table tr.active')).toContainText('u < f');
  await expect(page.locator('.sv-properties strong')).toHaveText(['正立', '放大', '虚像']);
});

test('实验记录页生成 u-v 图表和自动总结', async ({ page }) => {
  await page.getByRole('button', { name: '五种成像规律' }).click();
  await page.locator('[data-tab="records"]').click();
  await page.locator('#add-record').click();
  await page.locator('#task-card [data-law="2"]').click();
  await page.locator('#add-record').click();
  await expect(page.locator('.record-summary')).toContainText('共 2 次观测');
  await expect(page.locator('.record-chart')).toHaveAttribute('aria-label', '物距与像距实验数据图表');
  await expect(page.locator('.record-chart .chart-point')).toHaveCount(2);
});

test('点光源只显示光源点，不绘制发光提示线', async ({ page }) => {
  await page.goto(`/#config=${sceneCode({
    version: 2,
    elements: [{ kind: 'point-source', pos: [-10, 0], rot: 0, params: { wavelength: 550 } }],
  })}`);
  const source = page.locator('#elements .element-point-source');
  await expect(source.locator('.source-body')).toHaveCount(1);
  await expect(source.locator('.ray-hint, .source-ring')).toHaveCount(0);
});

test('物体位于透镜右侧时不显示虚假的成像公式结论', async ({ page }) => {
  await page.goto(`/#config=${sceneCode({
    version: 2,
    elements: [
      { kind: 'point-source', pos: [5, 0], rot: Math.PI, params: { wavelength: 550 } },
      { kind: 'convex-lens', pos: [0, 0], rot: 0, params: { f: 10, D: 6 } },
    ],
  })}`);
  await page.locator('#elements .element-convex-lens').click();
  await page.getByRole('tab', { name: '推导' }).click();
  await expect(page.locator('#calc')).toContainText('物体位于透镜右侧');
  await expect(page.locator('#calc [data-tex]')).toHaveCount(0);
});

test('Shift 拖动元件时临时关闭主光轴吸附', async ({ page }) => {
  const code = sceneCode({
    version: 2,
    elements: [{ id: 'screen', kind: 'screen', pos: [0, 4], rot: 0, params: { W: 10 } }],
  });
  await page.goto(`/#config=${code}`);
  let box = await page.locator('#elements .element-screen').boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 75, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('#elements .element-screen')).toHaveAttribute('transform', /translate\(400\.00 300\.00\)/);

  await page.goto(`/#config=${code}`);
  box = await page.locator('#elements .element-screen').boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  await page.keyboard.down('Shift');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 75, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const y = await page.locator('#elements .element-screen').evaluate((element) => {
    const match = /translate\(400\.00 ([\d.]+)\)/.exec(element.getAttribute('transform') ?? '');
    return match ? Number(match[1]) : NaN;
  });
  expect(y).toBeGreaterThan(290);
  expect(y).toBeLessThan(300);
});

test('凸凹透镜切换立即刷新类型和参数符号', async ({ page }) => {
  await page.getByRole('button', { name: '凸透镜成像' }).click();
  await page.getByRole('tab', { name: '成像' }).click();
  await page.getByRole('button', { name: '切换为凹透镜' }).click();
  await expect(page.locator('#elements .element-concave-lens')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '切换为凸透镜' })).toBeVisible();
  await page.getByRole('tab', { name: '参数' }).click();
  await expect(page.locator('input[data-key="f"]')).toHaveValue('-8');
});

test('透镜焦距变短时口径上限同步收紧', async ({ page }) => {
  await page.getByRole('button', { name: '凸透镜成像' }).click();
  await page.locator('#elements .element-convex-lens').click();
  const focal = page.locator('#params input[data-key="f"]');
  const aperture = page.locator('#params input[data-key="D"]');
  await focal.evaluate((el: HTMLInputElement) => {
    el.value = '2';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(aperture).toHaveAttribute('min', '1');
  await expect(aperture).toHaveAttribute('max', '1');
  await expect(aperture).toHaveValue('1');
  await expect(aperture.locator('..').locator('em')).toHaveText('1');
});

test('滑块聚焦时快捷键可一步撤销和重做，焦距与口径同步恢复', async ({ page }) => {
  await page.locator('[data-preset="lens"]').click();
  await page.locator('#elements .element-convex-lens').click();
  const focal = page.locator('input[data-key="f"]');
  const aperture = page.locator('input[data-key="D"]');
  await focal.press('Home');
  await expect(focal).toHaveValue('2');
  await focal.press('Control+z');
  await expect(focal).toHaveValue('8');
  await expect(aperture).toHaveValue('4');
  await focal.press('Control+Shift+z');
  await expect(focal).toHaveValue('2');
  await expect(aperture).toHaveValue('1');
  await page.locator('#undo').click();
  await expect(focal).toHaveValue('8');
});

test('参数滑块和拖动可逐步撤销', async ({ page }) => {
  await page.getByRole('button', { name: '凸透镜成像' }).click();
  const lens = page.locator('#elements .element-convex-lens');
  await lens.click();
  const range = page.locator('input[data-key="f"]');
  await range.evaluate((el: HTMLInputElement) => {
    el.value = '12';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(range).toHaveValue('12');
  await page.getByRole('button', { name: '撤销' }).click();
  await expect(page.locator('input[data-key="f"]')).toHaveValue('8');

  await page.getByRole('button', { name: '凸透镜成像' }).click();
  const selectedLens = page.locator('#elements .element-convex-lens');
  const transformBefore = await selectedLens.getAttribute('transform');
  const box = await selectedLens.boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 24, box.y + box.height / 2 + 8, { steps: 5 });
    await page.mouse.up();
  }
  await page.getByRole('button', { name: '撤销' }).click();
  await expect(selectedLens).toHaveAttribute('transform', transformBefore ?? '');
});

test('预设加载可以撤销并恢复完整场景', async ({ page }) => {
  await page.getByRole('button', { name: '平面镜成像' }).click();
  await expect(page.locator('#elements .element')).toHaveCount(2);
  await page.getByRole('button', { name: '撤销' }).click();
  await expect(page.locator('#elements .element')).toHaveCount(3);
  await expect(page.locator('#elements .element-convex-lens')).toHaveCount(1);
  await expect(page.locator('#print-report-content')).not.toBeVisible();
});

test('记录注入文本不可执行且打印入口可用', async ({ page }) => {
  await page.getByRole('button', { name: '凸透镜成像' }).click();
  await page.getByRole('tab', { name: '记录' }).click();
  await page.getByRole('button', { name: '记录当前' }).click();
  const observation = page.locator('.record input');
  await observation.fill('<img src=x onerror=alert(1)>');
  await observation.blur();
  await expect(page.locator('.record img, .record script')).toHaveCount(0);
  await expect(page.locator('#print-report-content')).toContainText('<img src=x onerror=alert(1)>');
  await page.evaluate(() => {
    (window as unknown as { printCalled?: boolean }).printCalled = false;
    window.print = () => { (window as unknown as { printCalled: boolean }).printCalled = true; };
  });
  await page.getByRole('button', { name: '打印报告' }).click();
  expect(await page.evaluate(() => (window as unknown as { printCalled: boolean }).printCalled)).toBe(true);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#app')).not.toBeVisible();
  await expect(page.locator('#print-report-content')).toBeVisible();
});

test('分享链接中的记录 id、description 和 observation 不会创建可执行 DOM', async ({ page }) => {
  const payload = {
    version: 2,
    elements: [{ kind: 'convex-lens', pos: [0, 0], rot: 0, params: { f: 10, D: 6, n: 1.5 } }],
    records: [{
      id: '"><img src=x onerror=alert(1)>',
      u: 10,
      v: 10,
      description: '<svg onload=alert(1)>倒立实像</svg>',
      receivable: true,
      observation: '<script>alert(1)</script>',
    }],
  };
  const code = Buffer.from(JSON.stringify(payload)).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await page.goto(`/#config=${code}`);
  await page.getByRole('tab', { name: '记录' }).click();
  await expect(page.locator('.record img, .record svg, .record script')).toHaveCount(0);
  await expect(page.locator('.record')).toContainText('倒立实像');
  await expect(page.locator('.record input')).toHaveValue('<script>alert(1)</script>');
});

test('主光线虚像和 u=f 分支保持安全几何', async ({ page }) => {
  const virtualPayload = {
    version: 2,
    elements: [
      { kind: 'f-source', pos: [-5, 0], rot: 0, params: { height: 4, wavelength: 550 } },
      { kind: 'convex-lens', pos: [0, 0], rot: 0, params: { f: 10, D: 6, n: 1.5 } },
    ],
  };
  const virtualCode = Buffer.from(JSON.stringify(virtualPayload)).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await page.goto(`/#config=${virtualCode}`);
  await page.locator('#principal-rays').check();
  await expect(page.locator('#principal-ray-layer .principal-ray')).toHaveCount(9);
  await expect(page.locator('#principal-ray-layer .principal-extension')).toHaveCount(3);

  const focusPayload = {
    version: 2,
    elements: [
      { kind: 'f-source', pos: [-10, 0], rot: 0, params: { height: 4, wavelength: 550 } },
      { kind: 'convex-lens', pos: [0, 0], rot: 0, params: { f: 10, D: 6, n: 1.5 } },
    ],
  };
  const focusCode = Buffer.from(JSON.stringify(focusPayload)).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await page.goto(`/#config=${focusCode}`);
  await page.locator('#principal-rays').check();
  await expect(page.locator('#principal-ray-layer .principal-extension')).toHaveCount(0);
  await expect(page.locator('#principal-ray-layer .principal-ray')).toHaveCount(6);
});

test('清空工作台同步取消预设高亮，撤销、重做和刷新保持一致', async ({ page }) => {
  const preset = page.locator('[data-preset="tir"]');
  const active = page.locator('[data-preset][aria-current="true"]');
  const elements = page.locator('#elements .element');
  const clear = page.getByRole('button', { name: '清空工作台' });
  await preset.click();
  await expect(preset).toHaveAttribute('aria-current', 'true');
  await expect(elements).toHaveCount(2);

  page.once('dialog', (dialog) => dialog.dismiss());
  await clear.click();
  await expect(preset).toHaveAttribute('aria-current', 'true');
  await expect(elements).toHaveCount(2);

  const expectCleared = async () => {
    await expect(elements).toHaveCount(0);
    await expect(active).toHaveCount(0);
    await expect(page.locator('#task-card')).toContainText('自由探索');
  };
  page.once('dialog', (dialog) => dialog.accept());
  await clear.click();
  await expectCleared();
  await page.locator('#undo').click();
  await expect(preset).toHaveAttribute('aria-current', 'true');
  await expect(elements).toHaveCount(2);
  await page.locator('#redo').click();
  await expectCleared();
  await page.reload();
  await expectCleared();
  await page.locator('[data-preset="free"]').click();
  await expect(active).toHaveAttribute('data-preset', 'free');
});

test('自由空场景和活动预设可以通过分享链接恢复', async ({ page }) => {
  await page.getByRole('button', { name: '自由探索' }).click();
  await expect(page.locator('#elements .element')).toHaveCount(0);
  await expect(page.locator('#task-card')).toContainText('自由探索');
  await page.reload();
  await expect(page.locator('#elements .element')).toHaveCount(0);
  await expect(page.locator('#task-card')).toContainText('自由探索');

  const code = sceneCode({
    version: 2,
    activePreset: 'prism',
    elements: [],
    records: [{
      id: 'empty-record', u: 10, v: 10, description: '实像',
      receivable: true, observation: '空场景记录',
    }],
  });
  await page.goto(`/#config=${code}`);
  await expect(page.locator('#elements .element')).toHaveCount(0);
  await expect(page.locator('#task-card')).toContainText('三棱镜色散');
  await page.getByRole('tab', { name: '记录' }).click();
  await expect(page.locator('.record input')).toHaveValue('空场景记录');
});

test('hashchange 前进后退会完整替换工作台和记录', async ({ page }) => {
  const first = sceneCode({
    version: 2,
    activePreset: 'mirror',
    elements: [{ id: 'first-screen', kind: 'screen', pos: [8, 0], rot: 0, params: { W: 10 } }],
    records: [{ id: 'first-record', u: 10, v: 10, description: '首场景', receivable: true, observation: '' }],
  });
  const second = sceneCode({
    version: 2,
    activePreset: 'prism',
    elements: [{ id: 'second-lens', kind: 'convex-lens', pos: [0, 0], rot: 0, params: { f: 8, D: 6 } }],
    records: [],
  });
  await page.goto(`/#config=${first}`);
  await expect(page.locator('#elements .element')).toHaveCount(1);
  await page.evaluate((hash) => { location.hash = hash; }, `#config=${second}`);
  await expect(page.locator('#elements .element-convex-lens')).toHaveCount(1);
  await expect(page.locator('#elements .element-screen')).toHaveCount(0);
  await expect(page.locator('#task-card')).toContainText('三棱镜色散');
  await page.goBack();
  await expect(page.locator('#elements .element-screen')).toHaveCount(1);
  await expect(page.locator('#elements .element-convex-lens')).toHaveCount(0);
  await page.getByRole('tab', { name: '记录' }).click();
  await expect(page.locator('.record')).toHaveCount(1);
  await expect(page.locator('.record')).toContainText('首场景');
});

test('F 成像面板根据实际像距提示移动方向并突出成像性质', async ({ page }) => {
  const show = async (u: number, x?: number) => {
    const elements = [
      { kind: 'f-source', pos: [-u, 0], params: { height: 2, wavelength: 550 } },
      { kind: 'convex-lens', pos: [0, 0], params: { f: 8, D: 4 } },
      ...(x === undefined ? [] : [{ kind: 'screen', pos: [x, 0], params: { W: 10 } }]),
    ];
    await page.goto(`/?u=${u}&x=${x}#config=${sceneCode({ version: 2, elements })}`);
    await page.locator('[data-tab="image"]').click();
  };
  const info = page.locator('#screen-view-info');
  const properties = info.locator('.sv-properties strong');
  // 同一光屏在 2f 处，改变物距后应分别向右、向左对焦。
  await show(12, 16);
  await expect(properties).toHaveText(['倒立', '放大', '实像']);
  await expect(info.locator('.sv-measures')).toContainText('焦距 f');
  await expect(info.locator('.sv-measures')).toContainText('8.0 cm');
  await expect(info.locator('.sv-measures')).toContainText('12.0 cm');
  await expect(info.locator('.sv-measures')).toContainText('24.0 cm');
  await expect(info.locator('.sv-spread')).toContainText('离焦 8.0 cm');
  await expect(info).toContainText('有模糊的实像');
  await expect(info).toContainText('向右移动');
  await expect(page.locator('.sv-f.sv-blurred')).toBeVisible();
  await expect(page.locator('.screen-f-image')).toHaveCount(0);
  await show(24, 16);
  await expect(properties).toHaveText(['倒立', '缩小', '实像']);
  await expect(info).toContainText('向左移动');
  await show(24, 12);
  await expect(info).toContainText('屏上实像清晰');
  await expect(info.locator('.sv-spread')).toHaveCount(0);
  await expect(info).not.toContainText('移动');
  await show(4, 16);
  await expect(properties).toHaveText(['正立', '放大', '虚像']);
  await expect(info).toContainText('虚像无法用光屏接收');
  await expect(info).not.toContainText('移动');
  await show(16);
  await expect(info).toContainText('添加光屏');
  await expect(info).not.toContainText('模糊');
});

test('光屏沿像面移动时保留完整 F 像，裁切、倾斜或虚像时撤销完成状态', async ({ page }) => {
  await page.getByRole('button', { name: '凸透镜成像' }).click();
  await expect(page.locator('#task-card .task-done')).toBeVisible();
  const outline = page.locator('#screen-hits .screen-f-image');
  await expect(outline).toBeVisible();
  const originalPath = await outline.getAttribute('d');
  const screenHits = page.locator('#screen-hits .screen-hit');
  await expect(screenHits).toHaveCount(5);
  expect(new Set(await screenHits.evaluateAll((nodes) =>
    nodes.map((node) => (node as SVGElement).dataset.rayId))).size).toBe(5);
  expect(await screenHits.evaluateAll((nodes) =>
    nodes.every((node) => (node as SVGCircleElement).dataset.whiteLight === 'true'))).toBe(true);
  await page.getByRole('tab', { name: '成像' }).click();
  await expect(page.locator('#screen-view-svg .sv-f.sv-captured')).toHaveCount(1);
  await expect(page.locator('#screen-view-info')).toContainText('屏上实像清晰');
  await expect(page.locator('.sv-properties strong')).toHaveText(['倒立', '等大', '实像']);

  const base = [
    { kind: 'f-source', pos: [-16, 0], rot: 0, params: { height: 4, wavelength: 550 } },
    { kind: 'convex-lens', pos: [0, 0], rot: 0, params: { f: 8, D: 10 } },
    { kind: 'screen', pos: [16, 0], rot: 0, params: { W: 10 } },
  ];
  const shifted = { ...base[2], pos: [16, 2] };
  await page.goto(`/#config=${sceneCode({ version: 2, elements: [base[0], base[1], shifted] })}`);
  await expect(page.locator('.element-screen')).toHaveAttribute('transform', 'translate(720.00 260.00) rotate(0.00)');
  await expect(page.locator('#task-card .task-done')).toBeVisible();
  await expect(outline).toHaveAttribute('d', originalPath!);
  await expect(page.locator('#screen-view-info')).toContainText('屏上实像');
  for (const screen of [
    { kind: 'screen', pos: [16, 4], rot: 0, params: { W: 10 } },
    { kind: 'screen', pos: [16, 20], rot: 0, params: { W: 10 } },
    { kind: 'screen', pos: [16, 0], rot: Math.PI / 4, params: { W: 10 } },
  ]) {
    await page.goto(`/#config=${sceneCode({ version: 2, activePreset: 'lens', elements: [...base.slice(0, 2), screen] })}`);
    await expect(page.locator('#task-card .task-done')).toHaveCount(0);
    await expect(page.locator('#screen-hits .screen-f-image')).toHaveCount(0);
    await page.getByRole('tab', { name: '成像' }).click();
    await expect(page.locator('#screen-view-svg .sv-f.sv-captured')).toHaveCount(0);
    await expect(page.locator('#screen-view-svg .sv-f.sv-theoretical')).toHaveCount(1);
    await expect(page.locator('#screen-view-info')).not.toContainText('模糊');
    await expect(page.locator('#screen-view-info .sv-note')).toContainText('光屏');
  }
  await page.goto(`/#config=${sceneCode({
    version: 2,
    activePreset: 'lens',
    elements: [base[0], { ...base[1], kind: 'concave-lens', params: { f: -8, D: 10 } }, base[2]],
  })}`);
  await expect(page.locator('#task-card .task-done')).toHaveCount(0);
});

test('白光经三棱镜色散后按实际波长颜色显示', async ({ page }) => {
  await page.goto(`/#config=${sceneCode({
    version: 2,
    elements: [
      { kind: 'point-source', pos: [-10, 0], rot: 0, params: { wavelength: 0 } },
      { kind: 'prism', pos: [0, 0], rot: 0, params: { A: 60, H: 7 } },
      { kind: 'screen', pos: [3, 0], rot: 0, params: { W: 20 } },
    ],
  })}`);
  const screenHits = page.locator('#screen-hits .screen-hit');
  await expect(screenHits).toHaveCount(5);
  const rendered = await screenHits.evaluateAll((nodes) => nodes.map((node) => {
    const circle = node as SVGCircleElement;
    return {
      rayId: circle.dataset.rayId,
      wavelength: circle.dataset.wavelength,
      whiteLight: circle.dataset.whiteLight,
      fill: circle.style.fill,
      cx: circle.getAttribute('cx'),
      cy: circle.getAttribute('cy'),
    };
  }));
  expect(new Set(rendered.map((hit) => hit.rayId)).size).toBe(1);
  expect(new Set(rendered.map((hit) => hit.wavelength)).size).toBe(5);
  expect(rendered.every((hit) => hit.whiteLight !== 'true')).toBe(true);
  expect(new Set(rendered.map((hit) => hit.fill)).size).toBeGreaterThan(1);
  for (const rayId of new Set(rendered.map((hit) => hit.rayId))) {
    const rayHits = rendered.filter((hit) => hit.rayId === rayId);
    const positions = rayHits.map((hit) => `${hit.cx},${hit.cy}`);
    expect(new Set(positions).size).toBe(rayHits.length);
  }
});

test('玻璃砖与平面镜预设参数生效', async ({ page }) => {
  await page.getByRole('button', { name: '平面镜成像' }).click();
  const mirror = page.locator('#elements .element-plane-mirror .body');
  await expect(mirror).toHaveAttribute('y1', '-140');
  await expect(mirror).toHaveAttribute('y2', '140');
  await page.getByRole('button', { name: '玻璃砖侧移' }).click();
  await expect.poll(async () => {
    const angle = await page.locator('#rays .ray').evaluateAll((nodes) => {
      for (const node of nodes) {
        const line = node as SVGLineElement;
        const dx = Number(line.getAttribute('x2')) - Number(line.getAttribute('x1'));
        const dy = Number(line.getAttribute('y2')) - Number(line.getAttribute('y1'));
        if (dx > 20 && line.getAttribute('x1') && Number(line.getAttribute('x1')) < 100) {
          return Math.atan2(-dy, dx) * 180 / Math.PI;
        }
      }
      return null;
    });
    return angle !== null && Math.abs(angle - 10) < 1;
  }).toBe(true);
});

test('新增与拖动位置使用同一 ±200 cm 边界并可往返分享链接', async ({ page }) => {
  await page.goto(`/#config=${sceneCode({
    version: 2,
    elements: [{ id: 'edge-screen', kind: 'screen', pos: [180, 0], rot: 0, params: { W: 10 } }],
  })}`);
  const workbench = page.locator('#workbench');
  const bounds = await workbench.boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) return;

  await workbench.evaluate((svg) => svg.setAttribute('viewBox', '3600 0 800 600'));
  const screen = page.locator('#elements .element-screen');
  const screenBox = await screen.boundingBox();
  expect(screenBox).not.toBeNull();
  if (!screenBox) return;
  const startX = screenBox.x + screenBox.width / 2;
  const startY = screenBox.y + screenBox.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 600, startY, { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => screen.getAttribute('transform')).toContain('translate(4400.00 300.00)');

  const payloadFromUrl = async () => page.evaluate(() => {
    const encoded = location.hash.slice('#config='.length).replace(/-/g, '+').replace(/_/g, '/');
    const padded = encoded + '='.repeat((4 - encoded.length % 4) % 4);
    return JSON.parse(decodeURIComponent(escape(atob(padded))));
  });
  await expect.poll(async () => (await payloadFromUrl()).elements[0].pos[0]).toBe(200);

  await workbench.evaluate((svg) => svg.setAttribute('viewBox', '4000 0 800 600'));
  await page.locator('#tool-list .tool-group-toggle').last().click();
  await page.locator('#tool-list button[data-tool="screen"]').click();
  await page.mouse.click(bounds.x + bounds.width * 0.75, bounds.y + bounds.height / 2);
  await expect(page.locator('#elements .element-screen')).toHaveCount(2);
  await expect.poll(async () => {
    const payload = await payloadFromUrl();
    return payload.elements.length === 2 ? payload.elements[1].pos[0] : null;
  }).toBe(200);
  const savedPositions = (await payloadFromUrl()).elements.map((element: { pos: number[] }) => element.pos);
  expect(savedPositions.every(([x, y]: number[]) =>
    Math.abs(x) <= 200 && Math.abs(y) <= 200)).toBe(true);
});

test('记录输入保留原生撤销并限制观察文本长度', async ({ page }) => {
  await page.getByRole('button', { name: '凸透镜成像' }).click();
  await page.getByRole('tab', { name: '记录' }).click();
  await page.getByRole('button', { name: '记录当前' }).click();
  const input = page.locator('.record input');
  await expect(input).toHaveAttribute('maxlength', '1000');
  await input.click();
  await input.pressSequentially('observation');
  await page.evaluate(() => {
    (window as unknown as { undoPrevented?: boolean }).undoPrevented = false;
    window.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        (window as unknown as { undoPrevented: boolean }).undoPrevented = event.defaultPrevented;
      }
    });
  });
  await input.press('Control+z');
  expect(await page.evaluate(() => (window as unknown as { undoPrevented: boolean }).undoPrevented)).toBe(false);
  await expect(page.locator('#elements .element')).toHaveCount(3);

  await input.evaluate((el: HTMLInputElement) => {
    el.value = '字'.repeat(1200);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(input).toHaveValue('字'.repeat(1000));
  await page.reload();
  await page.getByRole('tab', { name: '记录' }).click();
  await expect(page.locator('.record input')).toHaveValue('字'.repeat(1000));
});

test('只有记录时清空也必须确认', async ({ page }) => {
  const code = sceneCode({
    version: 2,
    activePreset: 'free',
    elements: [],
    records: [{
      id: 'record-only', u: 10, v: 10, description: '实像',
      receivable: true, observation: '保留记录',
    }],
  });
  await page.goto(`/#config=${code}`);
  await page.getByRole('tab', { name: '记录' }).click();
  await page.evaluate(() => {
    (window as unknown as { confirmCalls?: number }).confirmCalls = 0;
    window.confirm = () => {
      (window as unknown as { confirmCalls: number }).confirmCalls += 1;
      return false;
    };
  });
  await page.getByRole('button', { name: '清空工作台' }).click();
  expect(await page.evaluate(() => (window as unknown as { confirmCalls: number }).confirmCalls)).toBe(1);
  await expect(page.locator('.record input')).toHaveValue('保留记录');
});

test('单色波长控件只允许可见光范围', async ({ page }) => {
  await page.goto(`/#config=${sceneCode({
    version: 2,
    elements: [{ kind: 'parallel-source', pos: [-10, 0], rot: 0, params: { wavelength: 0 } }],
  })}`);
  await page.locator('#elements .element-parallel-source').click();
  const mode = page.locator('#params select[data-key="__wavelength-mode"]');
  const wavelength = page.locator('#params input[data-key="wavelength"]');
  await expect(mode).toHaveValue('white');
  await expect(wavelength).toBeDisabled();
  await expect(wavelength).toHaveAttribute('min', '380');
  await expect(wavelength).toHaveAttribute('max', '780');
  await mode.selectOption('mono');
  await expect(wavelength).toBeEnabled();
  await expect(wavelength).toHaveValue('550');
});

test('平行光角度滑块和分享链接采用一致的近轴范围', async ({ page }) => {
  await page.goto(`/#config=${sceneCode({
    version: 2,
    elements: [{ kind: 'parallel-source', pos: [-10, 0], rot: 0, params: { angle: 90 } }],
  })}`);
  await page.locator('#elements .element-parallel-source').click();
  const angle = page.locator('#params input[data-key="angle"]');
  await expect(angle).toHaveAttribute('min', '-10');
  await expect(angle).toHaveAttribute('max', '10');
  await expect(angle).toHaveValue('10');
});

test('分享链接中 f=2 cm 的孔径解析值与滑块边界一致', async ({ page }) => {
  await page.goto(`/#config=${sceneCode({
    version: 2,
    elements: [{ kind: 'convex-lens', pos: [0, 0], rot: 0, params: { f: 2, D: 12 } }],
  })}`);
  await page.locator('#elements .element-convex-lens').click();
  const aperture = page.locator('#params input[data-key="D"]');
  await expect(aperture).toHaveAttribute('min', '1');
  await expect(aperture).toHaveAttribute('max', '1');
  await expect(aperture).toHaveValue('1');
});

test('f=2 cm 最小口径下各物点仍可经透镜成像', async ({ page }) => {
  const elements = (height: number) => [
    { id: 'short-f', kind: 'f-source', pos: [-4, 0], rot: 0, params: { height, wavelength: 0 } },
    { id: 'short-lens', kind: 'convex-lens', pos: [0, 0], rot: 0, params: { f: 2, D: 1 } },
    { id: 'short-screen', kind: 'screen', pos: [4, 0], rot: 0, params: { W: 4 } },
  ];
  await page.goto(`/#config=${sceneCode({
    version: 2, activePreset: 'lens', elements: elements(0.5),
  })}`);
  await expect(page.locator('#task-card .task-done')).toContainText('已完成');
  const screenHits = page.locator('#screen-hits .screen-hit');
  await expect(screenHits).toHaveCount(5);
  expect(new Set(await screenHits.evaluateAll((nodes) =>
    nodes.map((node) => (node as SVGElement).dataset.rayId))).size).toBe(5);
  expect(await screenHits.evaluateAll((nodes) =>
    nodes.every((node) => (node as SVGCircleElement).dataset.whiteLight === 'true'))).toBe(true);
  await page.locator('#elements .element-f-source').click();
  await expect(page.locator('#params input[data-key="height"]')).toHaveAttribute('min', '0.5');

  await page.goto(`/#config=${sceneCode({
    version: 2, activePreset: 'lens', elements: elements(2),
  })}`);
  await expect(page.locator('#task-card .task-done')).toHaveCount(1);
  await expect(page.locator('#screen-hits .screen-f-image')).toBeVisible();
  await page.getByRole('tab', { name: '成像' }).click();
  await expect(page.locator('#screen-view-svg .sv-f.sv-captured')).toHaveCount(1);
  await expect(page.locator('#screen-view-info')).not.toContainText('移动');
});

test('半遮挡实验支持预测、上下遮挡、全遮、撤销和链接恢复', async ({ page }) => {
  await page.locator('[data-preset="half-lens"]').click();
  const brightness = page.locator('.sv-light b');
  const outline = page.locator('.screen-f-image');
  await expect(brightness).toHaveText('100%');
  const original = await outline.getAttribute('d');
  await page.getByRole('button', { name: '只剩上半部' }).click();
  await expect(page.locator('#task-card')).toContainText('像完整但变暗');
  await expect(brightness).toHaveText('50%');
  await expect(outline).toHaveAttribute('d', original!);
  await expect(page.locator('.sv-contour')).toHaveCSS('opacity', '0.5');
  await page.locator('[data-cover="lower"]').click();
  await expect(page.locator('.element-blocker')).toHaveAttribute('transform', /340.00/);
  await expect(brightness).toHaveText('50%');
  await expect(outline).toHaveAttribute('d', original!);
  await page.locator('[data-cover="full"]').click();
  await expect(brightness).toHaveText('0%');
  await expect(outline).toHaveCount(0);
  await expect(page.locator('.screen-hit')).toHaveCount(0);
  await page.locator('#undo').click();
  await expect(brightness).toHaveText('50%');
  await page.reload();
  await expect(brightness).toHaveText('50%');
  await page.locator('[data-cover="away"]').click();
  await expect(brightness).toHaveText('100%');
  const board = await page.locator('#elements .element-blocker').boundingBox();
  const lens = await page.locator('#elements .element-convex-lens').boundingBox();
  if (!board || !lens) throw new Error('缺少遮光板或透镜');
  await page.mouse.move(board.x + board.width / 2, board.y + board.height / 2);
  await page.mouse.down();
  await page.mouse.move(lens.x + lens.width / 2, lens.y, { steps: 6 });
  await page.mouse.up();
  await expect(brightness).toHaveText('50%');
  await page.locator('[data-cover="away"]').click();
  await page.locator('#elements .element-convex-lens').click();
  await page.locator('[data-tab="params"]').click();
  await page.locator('input[data-key="D"]').fill('2');
  await page.locator('[data-tab="image"]').click();
  await expect(brightness).toHaveText('50%');
  await expect(outline).toHaveAttribute('d', original!);
});

test('离焦模糊随光屏偏移连续变化并受口径限制', async ({ page }) => {
  const blurAt = async (x: number, D: number) => {
    const elements = [
      { kind: 'f-source', pos: [-16, 0], params: { height: 4 } },
      { kind: 'convex-lens', pos: [0, 0], params: { f: 8, D } },
      { kind: 'screen', pos: [x, 0], params: { W: 10 } },
    ];
    await page.goto(`/?x=${x}&D=${D}#config=${sceneCode({ version: 2, elements })}`);
    await page.locator('[data-tab="image"]').click();
    const filter = await page.locator('.sv-contour').evaluate((el) => getComputedStyle(el).filter);
    return Number(filter.match(/[\d.]+/)?.[0]);
  };
  const far = await blurAt(12, 4);
  const near = await blurAt(14, 4);
  expect(far).toBeGreaterThan(near);
  expect(near).toBeGreaterThan(0);
  expect(await blurAt(16, 4)).toBe(0);
  expect(await blurAt(20, 4)).toBeCloseTo(far);
  expect(await blurAt(12, 2)).toBeLessThan(far);
});

test('实验记录要求实像与经过透镜的光线同时落在光屏上', async ({ page }) => {
  const elements = (screenY: number | null) => [
    { id: 'source', kind: 'point-source', pos: [-20, 0], rot: 0, params: { wavelength: 550 } },
    { id: 'lens', kind: 'convex-lens', pos: [0, 0], rot: 0, params: { f: 10, D: 6 } },
    ...(screenY === null ? [] : [
      { id: 'screen', kind: 'screen', pos: [20, screenY], rot: 0, params: { W: 10 } },
    ]),
  ];
  for (const [screenY, expected] of [[0, '可承接'], [100, '不可承接'], [null, '不可承接']] as const) {
    await page.goto(`/#config=${sceneCode({ version: 2, elements: elements(screenY) })}`);
    await page.getByRole('tab', { name: '记录' }).click();
    await page.getByRole('button', { name: '记录当前' }).click();
    await expect(page.locator('.record')).toContainText('；' + expected);
  }
  for (const x of [-4, 4]) {
    const scene = elements(0);
    scene[0].pos = [x, 0];
    await page.goto(`/?x=${x}#config=${sceneCode({ version: 2, elements: scene })}`);
    await page.locator('[data-tab="records"]').click();
    await page.locator('#add-record').click();
    await expect(page.locator('.record')).toContainText('；不可承接');
  }
});

test('旧链接中越界光屏回到边界并保留其余元件和记录', async ({ page }) => {
  const payload = {
    version: 2,
    elements: [
      { id: 's', kind: 'f-source', pos: [-16, 0] },
      { id: 'l', kind: 'convex-lens', pos: [0, 0], params: { f: 8 } },
      { id: 'screen', kind: 'screen', pos: [201, 0] },
    ],
    records: [{ id: 'old', u: 16, v: 16, description: '实像', receivable: true, observation: '旧记录' }],
  };
  await page.goto(`/?legacy#config=${sceneCode(payload)}`);
  await expect(page.locator('#elements .element-f-source')).toHaveCount(1);
  await expect(page.locator('#elements .element-convex-lens')).toHaveCount(1);
  await expect(page.locator('#elements .element-screen')).toHaveAttribute('transform', 'translate(4400.00 300.00) rotate(0.00)');
  await page.locator('[data-tab="records"]').click();
  await expect(page.locator('.record input')).toHaveValue('旧记录');
});

test('接近焦点时记录的像距在刷新后保留', async ({ page }) => {
  const elements = [
    { kind: 'point-source', pos: [-8.001, 0], params: { wavelength: 550 } },
    { kind: 'convex-lens', pos: [0, 0], params: { f: 8, D: 4 } },
  ];
  await page.goto(`/?focus#config=${sceneCode({ version: 2, elements })}`);
  await page.locator('[data-tab="records"]').click();
  await page.locator('#add-record').click();
  await expect(page.locator('.record')).toContainText('v=64008.0 cm');
  await page.reload();
  await page.locator('[data-tab="records"]').click();
  await expect(page.locator('.record')).toContainText('v=64008.0 cm');
});

test('元件达到上限后新增失败会保留容量提示', async ({ page }) => {
  const elements = Array.from({ length: 128 }, (_, i) => ({
    id: `screen-${i}`,
    kind: 'screen',
    pos: [-200, -200],
    rot: 0,
    params: { W: 4 },
  }));
  await page.goto(`/#config=${sceneCode({ version: 2, elements })}`);
  const placed = page.locator('#elements .element');
  await expect(placed).toHaveCount(128);

  await page.locator('#tool-list .tool-group-toggle').last().click();
  await page.locator('#tool-list button[data-tool="screen"]').click();
  await expect(page.locator('#tool-list li[data-tool="screen"]')).toHaveClass(/active/);

  const bounds = await page.locator('#workbench').boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) return;
  await page.mouse.click(bounds.x + bounds.width * 0.75, bounds.y + bounds.height / 2);

  await expect(placed).toHaveCount(128);
  await expect(page.locator('#snap-hint')).toHaveText('工作台最多放置 128 个元件');
  await expect(page.locator('#tool-list li[data-tool="screen"]')).toHaveClass(/active/);
});

test('CSV Blob URL 在下载启动后延迟释放', async ({ page }) => {
  await page.getByRole('button', { name: '凸透镜成像' }).click();
  await page.getByRole('tab', { name: '记录' }).click();
  await page.evaluate(() => {
    const state = window as unknown as { revokeCalls: string[]; delayed?: () => void; delay?: number };
    state.revokeCalls = [];
    URL.createObjectURL = () => 'blob:test-csv';
    URL.revokeObjectURL = (url) => state.revokeCalls.push(url);
    HTMLAnchorElement.prototype.click = function click() {};
    window.setTimeout = ((callback: TimerHandler, delay?: number) => {
      state.delayed = callback as () => void;
      state.delay = delay;
      return 1;
    }) as typeof window.setTimeout;
  });
  await page.getByRole('button', { name: '导出 CSV' }).click();
  expect(await page.evaluate(() => (window as unknown as { revokeCalls: string[] }).revokeCalls)).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { delay: number }).delay)).toBe(1000);
  await page.evaluate(() => (window as unknown as { delayed: () => void }).delayed());
  expect(await page.evaluate(() => (window as unknown as { revokeCalls: string[] }).revokeCalls)).toEqual(['blob:test-csv']);
});

test('窄视口工作台和操作区无横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.locator('#workbench')).toBeVisible();
  const panelToggle = page.getByRole('button', { name: '实验面板' });
  await expect(panelToggle).toBeVisible();
  await expect(page.locator('#inspector')).toBeHidden();
  await panelToggle.click();
  await expect(panelToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#inspector')).toBeVisible();
  await panelToggle.click();
  await expect(page.getByRole('group', { name: '工作台缩放' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});


test('凹面镜没有光屏时仍检查遮挡，移开后恢复成像', async ({ page }) => {
  const show = async (x: number, y: number, L: number) => {
    await page.goto(`/#config=${sceneCode({ version: 2, activePreset: 'concave-mirror', elements: [
      { kind: 'f-source', pos: [-10, 1.5], rot: 0, params: { height: 3, wavelength: 590 } },
      { kind: 'concave-mirror', pos: [8, 0], rot: 0, params: { R: 12, D: 9 } },
      { kind: 'blocker', pos: [x, y], rot: 0, params: { L } },
    ] })}`);
  };
  await show(-6.1, 2.7, 4);
  await expect(page.locator('#screen-view-info')).toContainText('无法形成完整');
  await expect(page.locator('.mirror-image, .sv-f, .sv-properties')).toHaveCount(0);
  await expect(page.locator('#task-card')).not.toContainText('实像');
  await expect(page.locator('#calc')).toContainText('受阻');
  await show(-6, 0, 10);
  await expect(page.locator('#screen-view-info')).toContainText('完全遮挡');
  await expect(page.locator('.sv-light b')).toHaveText('0%');
  await expect(page.locator('.mirror-image, .sv-f, .sv-properties')).toHaveCount(0);
  await page.getByRole('tab', {name:'记录'}).click();
  await page.locator('#add-record').click();
  await expect(page.locator('.record')).toContainText('无法成像');
  await expect(page.locator('.chart-infinity')).toHaveCount(0);
  await show(-6, 10, 4);
  await expect(page.locator('.mirror-image.real')).toBeVisible();
  await expect(page.locator('#screen-view-info')).toContainText('实像');
});

test('预设自动适配视野，手动适配包含远处的旋转元件', async ({ page }) => {
  const zoom = page.locator('#zoom-reset');
  const fits = () => page.locator('#workbench').evaluate((svg) => {
    const rect = svg.getBoundingClientRect();
    const items = [...svg.querySelectorAll('.element,.mirror-image,.lab-label,#images > *')];
    return items.length > 0 && items.every(item => {
      const b = item.getBoundingClientRect();
      return b.left >= rect.left && b.right <= rect.right && b.top >= rect.top && b.bottom <= rect.bottom;
    });
  });
  await page.locator('#zoom-out').click();
  await page.locator('[data-preset="lens"]').click();
  await expect(zoom).toHaveText('80%');
  const presets = page.locator('[data-preset]');
  for (const button of await presets.all()) {
    const id = await button.getAttribute('data-preset');
    await page.locator('#workbench').hover();
    await page.mouse.wheel(0, -3000);
    await expect(zoom).toHaveText('400%');
    await button.click();
    await expect(button).toHaveAttribute('aria-current', 'true');
    if (id === 'free') {
      await expect(zoom).toHaveText('100%');
      await expect(page.locator('#elements .element')).toHaveCount(0);
    } else {
      await expect.poll(fits, { message: `预设 ${id} 应完整显示` }).toBe(true);
    }
  }
  await page.goto(`/#config=${sceneCode({version: 2, elements: [-1,1].map(sign => ({
    kind:'screen', pos:[180 * sign, 190 * sign], rot: Math.PI / 4, params: { W: 20 },
  }))})}`);
  await page.getByRole('button', {name: '一键缩放到合适'}).click();
  await expect.poll(fits).toBe(true);
  await zoom.click();
  await expect(zoom).toHaveText('100%');
  expect(await fits()).toBe(false);
});

test('拖动至右下角持续平移，松手停止且一次撤销整次拖动', async ({ page }) => {
  await page.goto(`/#config=${sceneCode({version: 2, elements: [
    {kind:'blocker', pos:[0,0], rot:0, params:{L:4}},
  ]})}`);
  const bench = page.locator('#workbench');
  const board = page.locator('.element-blocker');
  const rect = (await bench.boundingBox())!;
  const original = await board.getAttribute('transform');
  await board.hover();
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width - 6, rect.y + rect.height - 6);
  const offset = () => bench.evaluate((el: SVGSVGElement) => [el.viewBox.baseVal.x, el.viewBox.baseVal.y]);
  await expect.poll(async () => Math.min(...await offset())).toBeGreaterThan(30);
  const first = await offset();
  await expect.poll(async () => (await offset())[0]).toBeGreaterThan(first[0] + 20);
  await page.mouse.up();
  const stopped = await offset();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await offset()).toEqual(stopped);
  const b = (await board.boundingBox())!;
  expect(b.x + b.width).toBeLessThan(rect.x + rect.width);
  expect(b.y + b.height).toBeLessThan(rect.y + rect.height);
  await page.locator('#undo').click();
  await expect(board).toHaveAttribute('transform', original!);
});

test('球面镜 F 像、焦点和虚线延长线同步', async ({page}) => {
  await page.locator('[data-preset="concave-mirror"]').click();
  const info = page.locator('#screen-view-info');
  for (const [i, expected] of ['缩小','等大','放大','无穷远','虚像'].entries()) {
    await page.locator('.mirror-actions button').nth(i).click();
    await expect(info).toContainText(expected);
    await expect(page.locator('.mirror-image')).toHaveCount(i === 3 ? 0 : 1);
    await expect(page.locator('#overlay .virtual-line')).toHaveCount(i === 4 ? 2 : 0);
  }
  await page.locator('#toggle-lens').click();
  await expect(info).toContainText('缩小');
  await expect(page.locator('.mirror-image.virtual')).toBeVisible();
  await page.locator('[data-preset="convex-mirror"]').click();
  await expect(info).toContainText('0.25×');
  await page.getByRole('tab', {name:'记录'}).click();
  await page.locator('#add-record').click();
  await expect(page.locator('.record')).toContainText('正立、缩小的虚像');
});

test('水缸与玻璃砖的正弦比、垂直入射和六组测量', async ({page}) => {
  for (const [id,n] of [['water-index','1.330'],['glass-index','1.520']]) {
    await page.locator(`[data-preset="${id}"]`).click();
    await expect(page.locator('#calc .katex .mfrac')).toHaveCount(2);
    await expect(page.locator('#calc')).toContainText(n);
    const slider = page.getByRole('slider',{name:'入射角'});
    await slider.press('Home');
    await expect(page.locator('#calc')).toContainText('0/0');
    for (let i=0;i<6;i++) {
      await page.locator('.angle-actions button').nth(i).click();
      await expect(page.locator('.angle-control output')).toHaveText((i+1)*10+'.00°');
      await page.locator('.sample-record').click();
      await expect(page.locator('.sample-record')).toContainText(`已记 ${i+1} 组`);
    }
    await page.reload();
    await page.getByRole('tab',{name:'记录'}).click();
    await expect(page.locator('.measurement-table tbody tr')).toHaveCount(6);
    await expect(page.locator('.measurement-table tbody td:last-child')).toHaveText(Array(6).fill(n));
  }
});

test('拖过水缸标注和工作台文字时不会产生浏览器选区', async ({ page }) => {
  await page.getByRole('button', { name: '水的折射率' }).click();
  const normal = page.locator('#workbench .lab-label.normal');
  const refraction = page.locator('#workbench .lab-label.refraction');
  await expect(normal).toHaveText('法线');
  await expect(refraction).toHaveText('γ 32.1°');

  const title = page.locator('#stage-title');
  const coord = page.locator('#coord');
  for (const [start, end] of [[normal, refraction], [title, title], [coord, coord]]) {
    const from = (await start.boundingBox())!;
    const to = (await end.boundingBox())!;
    await page.mouse.move(from.x + 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width - 2, to.y + to.height / 2, { steps: 10 });
    await page.mouse.up();
    expect(await page.evaluate(() => window.getSelection()?.isCollapsed)).toBe(true);
  }
});

test('半圆玻璃砖临界角可重现并随折射率更新', async ({page}) => {
  await page.locator('[data-preset="tir"]').click();
  const calc = page.locator('#calc');
  await expect(calc).toContainText('发生全反射');
  await page.getByRole('button',{name:'30°'}).click();
  await expect(calc).toContainText('存在反射光和折射光');
  await page.getByRole('button',{name:'临界角'}).click();
  const grazing = page.locator('.grazing');
  await expect(grazing).toHaveCount(1);
  expect(await grazing.evaluate((el) => {
    const line = el as SVGLineElement;
    return line.y1.baseVal.value === line.y2.baseVal.value && line.x2.baseVal.value > line.x1.baseVal.value &&
      getComputedStyle(line).strokeDasharray !== 'none';
  })).toBe(true);
  await expect(calc).toContainText('90.00°');
  await page.reload();
  await expect(calc).toContainText('41.81°');
  await expect(calc).toContainText('90.00°');
  await page.locator('[data-preset="tir"]').click();
  await page.getByRole('tab',{name:'参数'}).click();
  await page.locator('#params [data-key="n"]').press('ArrowRight');
  await page.getByRole('button',{name:'临界角'}).click();
  await page.getByRole('tab',{name:'推导'}).click();
  await expect(calc).toContainText('41.47°');
  await expect(calc).toContainText('90.00°');
});

test('全反射棱镜显示直角转向', async ({page}) => {
  await page.locator('[data-preset="tir-prism"]').click();
  await expect(page.locator('#calc')).toContainText('45.00°');
  await expect(page.locator('#calc')).toContainText('转过 90.00°');
  await expect(page.locator('#rays .ray')).toHaveCount(4);
});

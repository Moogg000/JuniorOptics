import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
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
  await expect(page.locator('#screen-hits .screen-f-image')).toHaveCount(1);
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

test('凸凹透镜切换立即刷新类型和参数符号', async ({ page }) => {
  await page.getByRole('button', { name: '凸透镜成像' }).click();
  await page.getByRole('tab', { name: '成像' }).click();
  await page.getByRole('button', { name: '切换为凹透镜' }).click();
  await expect(page.locator('#elements .element-concave-lens')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '切换为凸透镜' })).toBeVisible();
  await page.getByRole('tab', { name: '参数' }).click();
  await expect(page.locator('input[data-key="f"]')).toHaveValue('-8');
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

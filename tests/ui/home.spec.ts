import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  // 固定抽样，避免用例依赖实际随机结果。
  await page.addInitScript(() => { Math.random = () => 0; });
});

test('首页每次进入重新抽取三张不同卡片', async ({ page }) => {
  const cards = page.locator('.question-card');
  const destinations = () => cards.evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  await page.goto('/');
  await expect(cards).toHaveCount(3);
  const first = await destinations();
  expect(new Set(first).size).toBe(3);

  await page.getByRole('link', { name: /打开工作台/ }).click();
  await expect(page.locator('#workbench')).toBeVisible();
  await page.evaluate(() => { Math.random = () => 0.999; });
  await page.getByRole('link', { name: '首页', exact: true }).click();
  await expect(page.getByRole('link', { name: /棱镜怎么让光拐直角/ })).toBeVisible();
  await expect(cards).toHaveCount(3);
  const next = await destinations();
  expect(new Set(next).size).toBe(3);
  expect(next).not.toEqual(first);
  await cards.first().click();
  await expect(page.locator('#question-title')).toContainText('棱镜怎么让光拐直角');
  await expect(page.locator('#elements .element-prism')).toBeVisible();
  await expect(page.getByRole('tab', { name: '成像' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.sv-prism-projection')).toBeVisible();

  await page.goBack();
  await expect(page.locator('#home-title')).toBeVisible();
  await page.reload();
  await expect(cards).toHaveCount(3);
  expect(await destinations()).toEqual(first);
});

test('望远镜光屏接到横向 F，分享重开也显示投影', async ({ page }) => {
  await page.goto('/#experiment=telescope-prism');
  const screen = page.locator('#elements .element-screen');
  const projection = page.locator('.sv-prism-projection');
  await expect(page.locator('#elements .element-f-source')).toBeVisible();
  await expect(screen).toHaveAttribute('transform', /rotate\(-90\.00\)/);
  await expect(page.locator('#screen-view-info')).toContainText('屏上投影');
  const litPositions = await page.locator('#screen-hits .screen-hit').evaluateAll((hits) =>
    [...new Set(hits.map((hit) => hit.getAttribute('cx')))],
  );
  expect(litPositions).toHaveLength(3);

  const coordinates = (await projection.getAttribute('d'))!.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  const [stemLeft, stemY, stemRight, stemEndY, armX, armY, armEndX, armEndY] = coordinates;
  expect(stemRight).toBeGreaterThan(stemLeft);
  expect(stemY).toBe(stemEndY);
  expect(armX).toBe(armEndX);
  expect(armY).not.toBe(armEndY);

  await page.getByRole('tab', { name: '推导' }).click();
  await expect(page.locator('#calc')).toContainText('转过 90.00°');
  await expect(page).toHaveURL(/#config=/);
  await page.reload();
  await expect(page.getByRole('tab', { name: '成像' })).toHaveAttribute('aria-selected', 'true');
  await expect(projection).toBeVisible();

  const bar = (await screen.locator('.screen-body').boundingBox())!;
  const start = { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + bar.width, start.y, { steps: 5 });
  await page.mouse.up();
  await expect(projection).toHaveCount(0);
  await expect(page.locator('#screen-view-info')).toContainText('光屏还未收到完整的 F 投影');
  await page.keyboard.press('Control+z');
  await expect(projection).toBeVisible();

  await page.locator('#elements .element-prism').click();
  await page.keyboard.press('Delete');
  await expect(page.locator('#elements .element-prism')).toHaveCount(0);
  await expect(projection).toHaveCount(0);
  await expect(page.locator('#screen-view-info')).toContainText('添加 F 光源、直角棱镜和光屏');
});

test('首页生活问题可直接打开预设并验证半遮挡', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '从生活里发现光学' })).toBeVisible();
  await expect(page.locator('#workbench')).toBeHidden();
  await page.getByRole('link', { name: /遮住半片镜头/ }).click();
  await expect(page.locator('#question-title')).toContainText('遮住半片镜头');
  await expect(page.locator('#task-card [data-predict]')).toHaveCount(4);
  await page.getByRole('button', { name: '完整但变暗' }).click();
  await expect(page.locator('#task-card')).toContainText('像完整但变暗');
  await expect(page.locator('#screen-view-info')).toContainText('50%');

  const sceneUrl = page.url();
  await page.getByRole('link', { name: '首页', exact: true }).click();
  await expect(page.locator('#home-title')).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(sceneUrl);
  await expect(page.locator('#screen-view-info')).toContainText('50%');
  await page.reload();
  await expect(page.locator('#question-title')).toContainText('遮住半片镜头');
});

test('化妆镜入口直接标出放大虚像与反向延长线交点', async ({ page }) => {
  await page.goto('/#experiment=concave-mirror');
  await expect(page.locator('#question-title')).toContainText('化妆镜');
  await expect(page.locator('#task-card')).toContainText('正立、放大的虚像');
  const lines = page.locator('.mirror-backtrace');
  const point = page.locator('.mirror-backtrace-point');
  await expect(lines).toHaveCount(2);
  await expect(point).toBeVisible();
  await expect(page.locator('.lab-label.backtrace')).toHaveText('反向延长线交点');
  for (const line of await lines.all()) {
    await expect(line).toHaveAttribute('x2', (await point.getAttribute('cx'))!);
    await expect(line).toHaveAttribute('y2', (await point.getAttribute('cy'))!);
  }

  await page.locator('.mirror-actions button').first().click();
  await expect(page.locator('.mirror-image.real')).toBeVisible();
  await expect(point).toHaveCount(0);
  await expect(lines).toHaveCount(0);
});

test('手机可进入圆镜和水面实验，也可直接打开常规工作台', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole('link', { name: /路口圆镜里的车/ }).click();
  await expect(page.locator('#elements .element-convex-mirror')).toBeVisible();
  await expect(page.locator('#question-step')).toContainText('把画布上的 F 拖近凸面镜');

  await page.getByRole('link', { name: '首页', exact: true }).click();
  await page.getByRole('link', { name: /吸管一进水/ }).click();
  await expect(page.locator('#question-step')).toContainText('入射角');
  const extension = page.locator('.apparent-depth-extension');
  const apparent = page.locator('.depth-point.apparent');
  const actual = page.locator('.depth-point.actual');
  await expect(extension).toBeVisible();
  await expect(page.getByText('视位置（看起来）', { exact: true })).toBeVisible();
  await expect(page.getByText('真实位置', { exact: true })).toBeVisible();
  const initialDepth = await apparent.getAttribute('cy');
  await page.getByRole('button', { name: '实验面板' }).click();
  const angle = page.getByRole('slider', { name: '入射角' });
  await expect(angle).toBeVisible();
  await page.getByRole('button', { name: '30°' }).click();
  await expect(angle).toHaveValue('30');
  await expect(apparent).not.toHaveAttribute('cy', initialDepth!);
  expect(Number(await apparent.getAttribute('cy'))).toBeLessThan(Number(await actual.getAttribute('cy')));
  const x = await apparent.getAttribute('cx');
  const y = await apparent.getAttribute('cy');
  await expect(extension).toHaveAttribute('x2', x!);
  await expect(extension).toHaveAttribute('y2', y!);
  await angle.press('Home');
  await expect(extension).toHaveCount(0);

  await page.getByRole('link', { name: '首页', exact: true }).click();
  await page.getByRole('link', { name: /打开工作台/ }).click();
  await expect(page.locator('#workbench')).toBeVisible();
  await expect(page.locator('#question-guide')).toBeHidden();
});

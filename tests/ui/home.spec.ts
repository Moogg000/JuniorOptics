import { test, expect } from '@playwright/test';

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

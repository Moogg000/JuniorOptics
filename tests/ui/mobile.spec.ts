import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('手机收起预设和工具后腾出画布空间，仍可缩放并操作实验面板', async ({ page }) => {
  await page.goto('/#lab');
  const toolboxToggle = page.locator('#mobile-toolbox-toggle');
  const presets = page.locator('#preset-list');
  const tools = page.locator('#tool-list');
  const workbench = page.locator('#workbench');
  const canvasHeight = () => workbench.evaluate((svg) => svg.getBoundingClientRect().height);

  await expect(toolboxToggle).toHaveAccessibleName('收起预设和工具');
  await expect(toolboxToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(presets).toBeVisible();
  await expect(tools).toBeVisible();
  const expandedHeight = await canvasHeight();

  await toolboxToggle.tap();
  await expect(toolboxToggle).toHaveAccessibleName('展开预设和工具');
  await expect(toolboxToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(presets).toBeHidden();
  await expect(tools).toBeHidden();
  expect(await canvasHeight()).toBeGreaterThan(expandedHeight + 100);

  const viewBox = await workbench.getAttribute('viewBox');
  await page.getByRole('button', { name: '放大', exact: true }).tap();
  await expect(page.locator('#zoom-reset')).toHaveText('125%');
  await expect(workbench).not.toHaveAttribute('viewBox', viewBox!);
  await page.getByRole('button', { name: '缩小', exact: true }).tap();
  await expect(workbench).toHaveAttribute('viewBox', viewBox!);
  await page.getByRole('button', { name: '一键缩放到合适' }).tap();
  await expect(workbench).not.toHaveAttribute('viewBox', viewBox!);

  const inspectorToggle = page.getByRole('button', { name: '实验面板' });
  await inspectorToggle.tap();
  await expect(page.locator('#inspector')).toBeVisible();
  await inspectorToggle.tap();
  await expect(page.locator('#inspector')).toBeHidden();

  await toolboxToggle.tap();
  await expect(presets).toBeVisible();
  await expect(tools).toBeVisible();
  expect(await canvasHeight()).toBe(expandedHeight);
  await page.getByRole('button', { name: '凸透镜成像' }).tap();
  await expect(page.locator('#elements .element-f-source')).toBeVisible();

  await toolboxToggle.tap();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(toolboxToggle).toBeHidden();
  await expect(presets).toBeVisible();
  await expect(tools).toBeVisible();
  await expect(page.locator('#inspector')).toBeVisible();
});

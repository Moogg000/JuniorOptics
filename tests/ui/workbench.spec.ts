import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('#workbench')).toBeVisible();
});

test('工具库折叠、标签页和快捷键帮助可用', async ({ page }) => {
  const firstGroup = page.locator('.tool-group').first();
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
  await expect(page).toHaveScreenshot('default.png', { fullPage: true, animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.03 });
  await page.getByRole('button', { name: '凸透镜成像' }).click();
  await expect(page).toHaveScreenshot('f-image.png', { fullPage: true, animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.03 });
  await page.getByRole('button', { name: '三棱镜色散' }).click();
  await expect(page).toHaveScreenshot('prism.png', { fullPage: true, animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.03 });
});

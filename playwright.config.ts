import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/ui',
  timeout: 30_000,
  fullyParallel: false,
  reporter: 'list',
  snapshotPathTemplate: '{testDir}/{testFilePath}-snapshots/{arg}{ext}',
  use: {
    baseURL: 'http://127.0.0.1:4173/JuniorOptics/',
    viewport: { width: 1280, height: 800 },
    screenshot: 'only-on-failure',
    // 固定 Edge Chromium，避免本机基准与 Windows CI Chromium 版本产生字体栅格差异。
    channel: 'msedge',
    launchOptions: process.env.PW_EXECUTABLE_PATH ? { executablePath: process.env.PW_EXECUTABLE_PATH } : undefined,
  },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1',
    url: 'http://127.0.0.1:4173/JuniorOptics/',
    reuseExistingServer: !process.env.CI,
  },
});

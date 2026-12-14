import { defineConfig } from '@playwright/test'
import { chromiumOptions } from './tests/chromium'

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  forbidOnly: !!process.env.CI,
  updateSnapshots: 'none',
  snapshotPathTemplate: '{testDir}/{testFilePath}-snapshots/{arg}{ext}',
  reporter: process.env.CI ? [['line'], ['html', { open: 'never' }]] : 'list',
  timeout: 90000,
  expect: { timeout: 15000 },
  use: {
    baseURL: process.env.BASE_URL || 'http://127.0.0.1:5173',
    launchOptions: {
      ...chromiumOptions,
      args: [
        ...chromiumOptions.args,
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
      ],
    },
    trace: process.env.CI ? 'retain-on-failure' : 'off',
    screenshot: 'only-on-failure',
  },
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: 'bun run dev --host 127.0.0.1 --strictPort --bypass-lock',
        env: { PIXEL_EPHEMERAL: '1' },
        url: 'http://127.0.0.1:5173',
        reuseExistingServer: false,
      },
})

import { chromium } from '@playwright/test'
import { existsSync } from 'node:fs'

// Use the full pinned browser in CI, including its screen capture support.
export const chromiumOptions = {
  executablePath:
    process.env.CHROMIUM_PATH ||
    (!process.env.CI && existsSync('/usr/bin/chromium')
      ? '/usr/bin/chromium'
      : chromium.executablePath()),
  args: ['--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
}

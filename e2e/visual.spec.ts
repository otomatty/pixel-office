import { expect, test } from '@playwright/test'
import { chromiumOptions } from '../tests/chromium'

// Use a common renderer and one reference for all host platforms.
test.use({
  launchOptions: {
    ...chromiumOptions,
    args: [...chromiumOptions.args, '--use-angle=swiftshader'],
  },
  viewport: { width: 800, height: 500 },
  deviceScaleFactor: 1,
  timezoneId: 'Asia/Tokyo',
})

// Exercise the real floor, lighting, avatars and lens. Omit DOM labels and
// controls so browser fonts, account names and notifications cannot affect it.
for (const [scene, hour] of [
  ['morning', '09'],
  ['night', '21'],
] as const) {
  test(`オフィス全景の描画 · ${scene}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(`2026-05-01T${hour}:30:00+09:00`))
    await page.route('**/api/session', async (route) => {
      const response = await route.fetch()
      const session = await response.json()
      expect(session.demo).toBe(true)
      session.user.settings.quality = 'mid'
      await route.fulfill({ response, json: session })
    })
    await page.goto('/')
    await expect(page.locator('.link-state.live')).toBeVisible()
    await expect(page.locator('.nameplate')).toHaveCount(6)
    await page.addStyleTag({
      content:
        'body * { visibility: hidden !important } #world canvas { visibility: visible !important }',
    })
    const floor = page.locator('#world canvas[data-camera-settled]')
    await expect(floor).toHaveScreenshot(`office-${scene}.png`, {
      threshold: 0.13,
      maxDiffPixelRatio: 0.003,
    })
  })
}

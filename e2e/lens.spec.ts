import { expect, test } from '@playwright/test'

test('焦点の前後で輪郭がぼけ、明部はにじみ、窓の光は手前の面で遮られる', async ({ page }) => {
  await page.goto('/?ready')
  const values = await page.evaluate(async (url) => {
    const { measureLens }: typeof import('./lens-scene') = await import(url)
    return measureLens()
  }, '/e2e/lens-scene.ts')
  expect(values.sharp).toBeLessThan(3)
  expect(values.lit).toBeGreaterThan(100)
  for (const blurred of [values.behind, values.ahead]) {
    expect(blurred).toBeGreaterThan(values.sharp + 15)
    expect(blurred).toBeLessThan(values.lit)
  }
  expect(values.halo).toBeGreaterThan(15)
  expect(values.sun).toBeGreaterThan(25)
  expect(values.blocked).toBeLessThan(3)
})

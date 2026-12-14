import { expect, type Page } from '@playwright/test'

export async function openDiagnostics(page: Page) {
  await page.getByRole('button', { name: '操作ガイド' }).click()
  await page.getByRole('button', { name: 'パフォーマンス診断' }).click()
  const panel = page.getByRole('complementary', { name: 'パフォーマンス診断' })
  await expect(panel).toBeVisible()
  return panel
}

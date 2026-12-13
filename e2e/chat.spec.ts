import { test, expect } from '@playwright/test'
import type { ClientEvent, ServerEvent } from '../src/types'

test('チャットの下書きと未確認の本文を保ち、再送が重複しない', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 520 })
  const sent: string[] = []
  let allow = false
  let disconnect: (() => void) | undefined
  await page.routeWebSocket('**/api/ws*', (socket) => {
    const server = socket.connectToServer()
    socket.onMessage((data) => {
      const event: ClientEvent = JSON.parse(String(data))
      if (event.type === 'chat' && event.id) sent.push(event.id)
      server.send(data)
    })
    server.onMessage((data) => {
      const event: ServerEvent = JSON.parse(String(data))
      if (event.type === 'chat' && !allow) {
        disconnect = () => {
          void socket.close({ code: 1012, reason: 'restart' })
        }
        return
      }
      socket.send(data)
    })
  })
  await page.goto('/')
  await expect(page.locator('.link-state.live')).toBeVisible()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const input = page.getByPlaceholder('メッセージを入力')
  const message = '再送テスト ' + crypto.randomUUID()
  await button('チャット').click()
  await input.fill(message)
  await button('閉じる').click()
  await button('チャット').click()
  await expect(input).toHaveValue(message)
  await input.press('Enter')
  await expect(page.locator('article.pending')).toContainText(message)
  await expect(button('再送')).toBeVisible({ timeout: 20000 })
  allow = true
  await button('再送').click()
  await expect(page.locator('article.pending')).toHaveCount(0)
  expect(sent).toHaveLength(2)
  expect(sent[0]).toBe(sent[1])
  await expect(page.getByText(message, { exact: true })).toHaveCount(1)

  allow = false
  disconnect = undefined
  const second = '切断前の発言 ' + crypto.randomUUID()
  await input.fill(second)
  await input.press('Enter')
  await expect.poll(() => !!disconnect).toBe(true)
  disconnect!()
  await expect(page.locator('article.pending')).toHaveCount(0)
  await expect(page.locator('.link-state.live')).toBeVisible()
  await expect(page.getByText(message, { exact: true })).toHaveCount(1)
  await expect(page.getByText(second, { exact: true })).toHaveCount(1)
  expect(sent).toHaveLength(3)
})

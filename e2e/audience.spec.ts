import { expect, test } from '@playwright/test'

test('配信対象の人数と名前を表示し、相手の在席状況や距離の変化に追従する', async ({ page }) => {
  await page.setViewportSize({ width: 860, height: 560 })
  await page.routeWebSocket('**/api/ws*', (socket) => {
    const server = socket.connectToServer()
    server.onMessage((data) => {
      const event = JSON.parse(String(data))
      if (event.type === 'init') {
        const me = event.players[0]
        event.players.push({ ...me, id: 'nearby', name: 'シオン', x: me.x + 2 })
        socket.send(JSON.stringify(event))
      } else socket.send(data)
    })
    update = (patch) => socket.send(JSON.stringify({ type: 'update', id: 'nearby', patch }))
  })
  let update!: (patch: Record<string, unknown>) => void
  await page.goto('/')
  await expect(page.locator('.link-state.live')).toBeVisible()
  const audience = page.locator('#audience')
  await expect(audience).toBeHidden()
  await page.getByRole('button', { name: 'マイクをオン', exact: true }).click()
  await expect(audience).toHaveText('配信対象 1人')
  await audience.click()
  await page.getByRole('searchbox').fill('シオン')
  await expect(page.locator('#people .person:visible')).toHaveCount(1)
  const info = page.locator('#range-nearby')
  await expect(info).toContainText('音声の配信対象')
  update({ presence: 'focus' })
  await expect(audience).toHaveText('配信対象 0人')
  await expect(info).toContainText('通話停止中')
  update({ presence: 'ok', x: 12 })
  await expect(info).toContainText('通話範囲外')
  update({ x: 1 })
  await expect(audience).toHaveText('配信対象 1人')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'マイクをオフ', exact: true }).click()
  await expect(audience).toBeHidden()
})

test('発話・在席の表示が変わっても静止した3Dフロアは描き直さない', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 520 })
  await page.clock.setFixedTime(new Date('2026-05-01T12:00:00Z'))
  let update!: (patch: Record<string, unknown>) => void
  await page.routeWebSocket('**/api/ws*', (socket) => {
    const server = socket.connectToServer()
    server.onMessage((data) => {
      const event = JSON.parse(String(data))
      if (event.type === 'init') {
        const me = event.players[0]
        event.players.push({ ...me, id: 'peer', name: 'ナオ', x: me.x + 1 })
        socket.send(JSON.stringify(event))
      } else socket.send(data)
    })
    update = (patch) => socket.send(JSON.stringify({ type: 'update', id: 'peer', patch }))
  })
  await page.goto('/')
  const label = page.locator('.nameplate:not(.self)')
  await expect(label).toHaveText('ナオ')
  await expect(page.locator('#world canvas[data-camera-settled]')).toHaveCount(1)
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const original = WebGL2RenderingContext.prototype.drawElements
    WebGL2RenderingContext.prototype.drawElements = function (...args) {
      document.body.dataset.drawn = 'yes'
      return original.apply(this, args)
    }
  })
  update({ speaking: true, audio: true })
  await expect(label).toHaveClass(/speaking/)
  update({ speaking: false, audio: false, presence: 'focus' })
  await expect(label.locator('.status')).toHaveClass(/focus/)
  await expect(label).not.toHaveClass(/speaking/)
  await page.evaluate(async () => {
    await new Promise((resolve) => setTimeout(() => requestAnimationFrame(resolve), 100))
  })
  expect(await page.locator('body').getAttribute('data-drawn')).toBeNull()
})

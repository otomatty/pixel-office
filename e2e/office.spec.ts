import { PerspectiveCamera, Vector3 } from 'three'
import { floorHeight, upperLevel, stepRise, steps } from '../src/layout'
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import type { Profile, ServerEvent, Session } from '../src/types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const self = (page: Page) => page.locator('.nameplate.self')
const colleague = (page: Page) => page.locator('.nameplate:not(.self)')

async function profile(page: Page): Promise<Profile> {
  const response = await page.request.get('/api/session')
  expect(response.ok()).toBeTruthy()
  const { user, demo }: Session = await response.json()
  if (!demo || !user) throw new Error('These tests require a local demo server')
  return user
}

async function enter(page: Page) {
  await page.goto('/')
  await expect(self(page)).toBeVisible()
  return profile(page)
}

test('別のブラウザに移動・ノック・在席状況・チャットが届き、再入室しても履歴が読める', async ({
  browser,
  page,
}) => {
  const me = await enter(page)
  const peer = await browser.newPage()
  try {
    let lastZ = me.z
    peer.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname !== '/api/ws') return
      socket.on('framereceived', ({ payload }) => {
        const message: ServerEvent = JSON.parse(String(payload))
        if (message.type === 'update' && message.id === me.id && message.patch.z !== undefined)
          lastZ = message.patch.z
      })
    })
    const other = await enter(peer)
    expect(other.id).not.toBe(me.id)
    await expect(colleague(page)).toHaveText(other.name)
    await expect(colleague(peer)).toHaveText(me.name)

    await page.keyboard.down('w')
    try {
      await expect.poll(() => lastZ).toBeLessThan(me.z - 0.3)
    } finally {
      await page.keyboard.up('w')
    }

    await colleague(page).click()
    await button(page, 'ノック').click()
    await button(peer, 'あとで').click()
    await page.keyboard.press('Escape')
    await button(page, '在席状況').click()
    await page.getByText('集中中', { exact: true }).click()
    await expect(colleague(peer).locator('.status')).toHaveClass(/focus/)

    await button(page, 'メンバー').click()
    await expect(button(page, 'ノック')).toBeDisabled()
    await button(page, '閉じる').click()
    const body = 'お疲れさまです！ ' + Date.now()
    await button(page, 'チャット').click()
    await page.getByPlaceholder('メッセージを入力').fill(body)
    await button(page, '送信').click()
    await button(peer, 'チャット').click()
    await expect(peer.getByText(body, { exact: true })).toBeVisible()
    await page.reload()
    await expect(self(page).locator('.status')).toHaveClass(/focus/)
    const restored = await profile(page)
    expect(restored.id).toBe(me.id)
    expect(restored.z).toBeCloseTo(lastZ, 2)
    await button(page, 'チャット').click()
    await expect(page.getByText(body, { exact: true })).toBeVisible()
  } finally {
    await peer.close()
  }
})

test('画質とカメラを保存し、通信断の後も同じユーザーで状態を更新できる', async ({ page }) => {
  const connections: WebSocketRoute[] = []
  await page.routeWebSocket('**/api/ws', (socket) => {
    const server = socket.connectToServer()
    server.onMessage((data) => {
      if (JSON.parse(String(data)).type === 'init') connections.push(socket)
      socket.send(data)
    })
  })
  const me = await enter(page)
  await button(page, '設定').click()
  await page.locator('select[name="quality"]').selectOption('low')
  await button(page, '保存').click()
  await expect.poll(async () => (await profile(page)).settings.quality).toBe('low')
  await expect(page.locator('select[name="quality"]')).toBeHidden()
  await page.keyboard.press('e')
  await expect.poll(async () => (await profile(page)).settings.yaw).not.toBe(me.settings.yaw)

  // Interrupt the live connection. The next handshake must restore the same session.
  expect(connections).toHaveLength(1)
  await connections[0].close({ code: 1012, reason: 'service restart' })
  await expect.poll(() => connections.length).toBeGreaterThan(1)
  await button(page, '在席状況').click()
  await page.getByText('離席', { exact: true }).click()
  await expect.poll(async () => (await profile(page)).presence).toBe('away')
  await page.reload()
  await expect(self(page)).toHaveText(me.name)
  await expect(self(page).locator('.status')).toHaveClass(/away/)
  await button(page, '設定').click()
  await expect(page.locator('select[name="quality"]')).toHaveValue('low')
  await button(page, '見た目を変更').click()
  await expect(page.locator('#poses canvas')).toHaveCount(4)
  await button(page, '次の髪型').click()
  await button(page, '保存').click()
  await expect.poll(async () => (await profile(page)).avatar.hair).not.toBe(me.avatar.hair)
})

for (const [label, goal] of [
  ['上段の床', new Vector3(1.15, upperLevel, -3.5)],
  ['一段目の垂直面', new Vector3(1.15, stepRise / 2, steps[0].rear)],
] as const) {
  test(`低い視点から${label}をクリックすると指定地点まで歩く`, async ({ page }) => {
    const me = await enter(page)
    await expect(page.locator('.link-state.live')).toBeVisible()
    const bounds = (await page.getByLabel('オフィスのフロア').boundingBox())!
    const { distance, pitch } = me.settings
    const tilt = (pitch * Math.PI) / 180
    const camera = new PerspectiveCamera(22, bounds.width / bounds.height, 0.1, 110)
    camera.position.set(me.x, 0.75 + distance * Math.sin(tilt), me.z + distance * Math.cos(tilt))
    camera.lookAt(me.x, 0.75, me.z)
    camera.updateMatrixWorld()
    const click = goal.clone().project(camera)
    await page.mouse.click(
      bounds.x + ((1 + click.x) * bounds.width) / 2,
      bounds.y + ((1 - click.y) * bounds.height) / 2,
    )
    await expect
      .poll(
        async () => {
          const pos = await profile(page)
          if (floorHeight(pos.x, pos.z) !== floorHeight(goal.x, goal.z)) return Infinity
          return Math.hypot(pos.x - goal.x, pos.z - goal.z)
        },
        { timeout: 30000 },
      )
      .toBeLessThan(0.12)
  })
}

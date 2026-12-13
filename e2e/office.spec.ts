import { PerspectiveCamera, Vector3 } from 'three'
import { desks, seatedPosition } from '../src/seats'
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
    await expect(page.locator('#notice')).toHaveText(other.name + ' さんをノックしました')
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
  await page.routeWebSocket('**/api/ws*', (socket) => {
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
    const { x, y } = await project(page, me, goal)
    await page.mouse.click(x, y)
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

async function project(page: Page, me: Profile, goal: Vector3) {
  // The seat acknowledgement can arrive before the camera finishes following the player.
  const floor = page.getByLabel('オフィスのフロア')
  await expect(floor).toHaveAttribute('data-camera-settled', '')
  const bounds = (await floor.boundingBox())!
  const { distance, pitch, yaw } = me.settings
  const tilt = (pitch * Math.PI) / 180
  const camera = new PerspectiveCamera(22, bounds.width / bounds.height, 0.1, 110)
  const radius = distance * Math.cos(tilt)
  const y = floorHeight(me.x, me.z) + 0.75
  camera.position.set(
    me.x + radius * Math.sin(yaw),
    y + distance * Math.sin(tilt),
    me.z + radius * Math.cos(yaw),
  )
  camera.lookAt(me.x, y, me.z)
  camera.updateMatrixWorld()
  const click = goal.clone().project(camera)
  return {
    x: bounds.x + ((1 + click.x) * bounds.width) / 2,
    y: bounds.y + ((1 - click.y) * bounds.height) / 2,
  }
}

const chair = desks.find((d) => d.x > 0 && d.z < 0)!.rows[1].chairs[0]
const chairBack = new Vector3(chair.x, upperLevel + 0.9, chair.z + 0.395)

test('空席まで歩いて座り、別の参加者にも着席と立ち上がりが届く', async ({ page, browser }) => {
  await page.setViewportSize({ width: 960, height: 590 })
  const me = await enter(page)
  await expect(page.locator('.link-state.live')).toBeVisible()
  const peer = await browser.newPage({ viewport: { width: 780, height: 530 } })
  try {
    const updates: string[] = []
    peer.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname !== '/api/ws') return
      socket.on('framereceived', ({ payload }) => {
        const message: ServerEvent = JSON.parse(String(payload))
        if (message.type === 'update' && message.id === me.id && 'seat' in message.patch)
          updates.push(message.patch.seat ?? 'standing')
      })
    })
    await enter(peer)
    await expect(colleague(peer)).toHaveText(me.name)
    const { x, y } = await project(page, me, chairBack)
    await page.mouse.move(x, y)
    await expect(page.locator('.seat-hint')).toHaveText('座る')
    await page.mouse.click(x, y)
    const stand = button(page, '立ち上がる')
    await expect(stand).toBeVisible({ timeout: 30000 })
    expect(await profile(page)).toMatchObject(seatedPosition(chair))
    await expect.poll(() => updates).toEqual([chair.id])
    await page.keyboard.press('e')
    await expect.poll(async () => (await profile(page)).settings.yaw).toBe(Math.PI / 2)
    expect((await profile(page)).seat).toBe(chair.id)
    await page.keyboard.press('Space')
    await expect.poll(() => updates).toEqual([chair.id, 'standing'])
    expect(await profile(page)).toMatchObject({ ...chair.exit, seat: null })
    await page.keyboard.press('Space')
    await expect(stand).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => updates).toEqual([chair.id, 'standing', chair.id, 'standing'])
  } finally {
    await peer.close()
  }
})

test.describe('タッチ操作', () => {
  test.use({ hasTouch: true, viewport: { width: 430, height: 750 } })
  test('席をタップして座り、ボタンと床のタップで席を空ける', async ({ page }) => {
    const me = await enter(page)
    await expect(page.locator('.link-state.live')).toBeAttached()
    const { x, y } = await project(page, me, chairBack)
    await page.touchscreen.tap(x, y)
    const stand = button(page, '立ち上がる')
    await expect(stand).toBeVisible({ timeout: 30000 })
    await stand.tap()
    await expect(button(page, '座る')).toBeVisible()
    await button(page, '座る').tap()
    await expect(stand).toBeVisible()
    const goal = await project(page, await profile(page), new Vector3(0, 0, 0))
    await page.touchscreen.tap(goal.x, goal.y)
    await expect.poll(async () => (await profile(page)).seat).toBeNull()
    await expect
      .poll(async () => {
        const { x, z } = await profile(page)
        return Math.hypot(x, z)
      })
      .toBeLessThan(0.12)
  })
})

test('応答前のキャンセルと回線切断で席を解放し、遅れた着席応答は無視する', async ({ page }) => {
  await page.setViewportSize({ width: 840, height: 520 })
  const sockets: WebSocketRoute[] = []
  let release: (() => void) | undefined
  let hold = true
  await page.routeWebSocket('**/api/ws*', (socket) => {
    const server = socket.connectToServer()
    server.onMessage((data) => {
      const event: ServerEvent = JSON.parse(String(data))
      if (event.type === 'init') sockets.push(socket)
      if (hold && event.type === 'sit' && event.accepted) {
        hold = false
        release = () => socket.send(data)
        return
      }
      socket.send(data)
    })
  })
  const me = await enter(page)
  await expect(page.locator('.link-state.live')).toBeVisible()
  const { x, y } = await project(page, me, chairBack)
  await page.mouse.click(x, y)
  await expect.poll(() => Boolean(release), { timeout: 30000 }).toBe(true)
  await button(page, '移動を中止').click()
  await expect.poll(async () => (await profile(page)).seat).toBeNull()
  release!()
  await expect(button(page, '座る')).toBeVisible()
  await button(page, '座る').click()
  await expect(button(page, '立ち上がる')).toBeVisible()
  expect((await profile(page)).seat).toBe(chair.id)
  await sockets[0].close({ code: 1012, reason: 'service restart' })
  await expect.poll(() => sockets.length).toBeGreaterThan(1)
  await expect(button(page, '座る')).toBeVisible()
  expect(await profile(page)).toMatchObject({ ...chair.exit, seat: null })
})

test('初期俯角で全45席を4方向のいずれかから選択でき、座面の高さが一致する', async ({ page }) => {
  await page.goto('/?ready')
  const result = await page.evaluate(async (url) => {
    const { checkSeatSurfaces }: typeof import('./seat-scene') = await import(url)
    return checkSeatSurfaces()
  }, '/e2e/seat-scene.ts')
  expect(result).toEqual({ misaligned: [], obscured: [] })
})

test('4方向でカメラを60度まで上げても腰は座面に残り、靴は座面の前に出る', async ({ page }) => {
  await page.goto('/?ready')
  const result = await page.evaluate(async (url) => {
    const { measureSeatAnchor }: typeof import('./seat-scene') = await import(url)
    return measureSeatAnchor()
  }, '/e2e/seat-scene.ts')
  expect(result.maxHeightError).toBeLessThan(0.01)
  expect(result.minClearance).toBeGreaterThanOrEqual(0)
  expect(result.maxDepthError).toBeLessThan(0.001)
  expect(result.minBootReach).toBeGreaterThan(0.4)
})

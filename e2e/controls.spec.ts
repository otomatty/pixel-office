import { expect, test } from '@playwright/test'

test('リアクション・退出・機器の確認と再入室', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  await expect(page.locator('.link-state.live')).toBeVisible()
  await page.locator('.nameplate.self').click()
  await expect(button('集中中')).toBeVisible()
  await page.keyboard.press('Escape')
  await button('リアクション').click()
  await button('👋').click()
  await expect(page.locator('.reaction:visible')).toHaveText('👋')
  await button('操作ガイド').click()
  await expect(page.getByText('オフィスを歩く')).toBeVisible()
  await button('閉じる').click()
  await button('退出').click()
  await expect(button('キャンセル')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button('退出')).toBeFocused()
  await button('退出').click()
  await button('退出する').click()
  await expect(page.getByText('入室の準備')).toBeVisible()
  await button('カメラをオン').click()
  await expect(page.locator('#preview video')).toBeVisible()
  await button('マイクをオン').click()
  await expect(button('マイクをオフ')).toBeVisible()
  await page.locator('select[name="presence"]').selectOption('focus')
  await expect(page.locator('#preview video')).toHaveCount(0)
  await expect(button('マイクをオン')).toBeVisible()
  await button('オフィスに入る').click()
  await expect(page.locator('.link-state.live')).toBeVisible()
  await expect(page.locator('.nameplate.self .focus')).toBeVisible()
  await button('設定').click()
  await button('ログアウト').click()
  await expect(page.getByRole('link', { name: 'デモにログイン' })).toBeVisible()
  await page.getByRole('link', { name: 'デモにログイン' }).click()
  await expect(page.locator('.nameplate.self .focus')).toBeVisible()
  expect(errors).toEqual([])
})

test('初期視点は俯角15度で、カメラ設定の変更後も視点をリセットできる', async ({ page }) => {
  const textures = new Set<string>()
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname
    if (response.ok() && (path.endsWith('.webp') || path.endsWith('originals.png')))
      textures.add(path.split('/').pop()!)
  })
  await page.goto('/')
  await expect(page.locator('.link-state.live')).toBeVisible()
  expect([...textures].sort()).toEqual(['materials.webp', 'originals.png', 'skyline.webp'])
  const settings = async () => (await (await page.request.get('/api/session')).json()).user.settings
  await expect.poll(settings).toMatchObject({ pitch: 15, distance: 27 })
  await page.getByRole('button', { name: '設定', exact: true }).click()
  await page.locator('input[name=pitch]').fill('35')
  await page.locator('input[name=distance]').fill('48')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect.poll(settings).toMatchObject({ pitch: 35, distance: 48 })
  await page.getByRole('button', { name: '視点をリセット' }).click()
  await expect.poll(settings).toMatchObject({ pitch: 15, distance: 27 })
})

test.describe('端末の現地時刻', () => {
  test.use({ timezoneId: 'Asia/Tokyo' })
  test('移動せずに日付をまたいでも分の切り替わりで壁時計を描き直す', async ({ page }) => {
    // At midnight the ambient light is constant. Only the clock hands move.
    await page.clock.install({ time: new Date('2026-12-13T23:59:00+09:00') })
    await page.goto('/')
    await expect(page.locator('.link-state.live')).toBeVisible()
    await page.clock.pauseAt(new Date('2026-12-13T23:59:50+09:00'))
    const bounds = (await page.getByLabel('オフィスのフロア').boundingBox())!
    const size = Math.floor(bounds.height * 0.09)
    const clock = () =>
      page.screenshot({
        clip: {
          x: bounds.x + (bounds.width - size) / 2,
          y: bounds.y + bounds.height * 0.045,
          width: size,
          height: size,
        },
      })
    const before = await clock()
    await page.clock.fastForward(8000)
    expect((await clock()).equals(before)).toBe(true)
    await page.clock.fastForward(3000)
    await page.clock.runFor(50)
    expect((await clock()).equals(before)).toBe(false)
  })
})

test('窓ガラスは奥の壁にだけ4面あり、入口と左右の壁にはない', async ({ page }) => {
  await page.goto('/?ready')
  const counts = await page.evaluate(async (url) => {
    const { buildWalls } = await import(url)
    // Count the glass meshes themselves, independent of the current camera cutaway.
    const glass = {}
    const noop = () => {}
    const { facades } = buildWalls({ add: noop }, glass, { box: noop, flush: noop, pot: noop })
    const result: Record<string, number> = {}
    for (const { wall, group } of facades) {
      result[wall.name] = 0
      group.traverse((part: { material?: unknown }) => {
        if (part.material === glass) result[wall.name]++
      })
    }
    return result
  }, '/src/walls.ts')
  expect(counts).toEqual({ north: 4, south: 0, east: 0, west: 0 })
})

test('Q / E と横スワイプは1回90度ずつ回転し、斜めの旧設定も4方向に揃う', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 900, height: 560 })
  await page.goto('/?ready')
  const profile = async () => (await (await page.request.get('/api/session')).json()).user
  const original = await profile()
  const quarter = Math.PI / 2
  const result = await page.request.patch('/api/profile', {
    data: { settings: { ...original.settings, yaw: 1.09 } },
    headers: { Origin: new URL(baseURL!).origin },
  })
  expect(result.ok()).toBeTruthy()
  expect((await result.json()).settings.yaw).toBe(quarter)
  await page.goto('/')
  await expect(page.locator('.link-state.live')).toBeVisible()
  const heading = async () => (await profile()).settings.yaw
  await page.keyboard.press('e')
  await expect.poll(heading).toBe(Math.PI)
  const swipe = async (dx: number, dy = 0) => {
    await page.mouse.move(500, 323)
    await page.mouse.down()
    await page.mouse.move(500 + dx, 323 + dy, { steps: 4 })
    await page.mouse.up()
  }
  await swipe(-395)
  await expect.poll(heading).toBe(-quarter)
  await swipe(82)
  await expect.poll(heading).toBe(Math.PI)
  // A real turn after each ignored gesture forces a separate profile save.
  await swipe(22)
  await page.keyboard.press('q')
  await expect.poll(heading).toBe(quarter)
  await swipe(-45, 175)
  await page.keyboard.press('e')
  await expect.poll(heading).toBe(Math.PI)
  await page.reload()
  await expect(page.locator('.link-state.live')).toBeVisible()
  await page.keyboard.press('q')
  await expect.poll(heading).toBe(quarter)
  expect(await profile()).toMatchObject({ x: original.x, z: original.z })
})

test.describe('タッチでのカメラ操作', () => {
  test.use({ hasTouch: true, viewport: { width: 430, height: 750 } })
  test('左右のスワイプは1回90度で止まり、縦スワイプは回転しない', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('.link-state.live')).toBeAttached()
    const profile = async () => (await (await page.request.get('/api/session')).json()).user
    const original = await profile()
    const heading = async () => (await profile()).settings.yaw
    // Playwright's touchscreen helper only taps. Send a native Chromium
    // touch sequence so pointer capture and touch-action are exercised.
    const input = await page.context().newCDPSession(page)
    const swipe = async (dx: number, dy: number) => {
      const point = (t: number) => ({ x: 215 + dx * t, y: 345 + dy * t })
      await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(0)] })
      for (const t of [0.5, 1])
        await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(t)] })
      await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    await swipe(-165, 0)
    await expect.poll(heading).toBe(Math.PI / 2)
    await swipe(166, 0)
    await expect.poll(heading).toBe(0)
    await swipe(-45, 170)
    await page.keyboard.press('e')
    await expect.poll(heading).toBe(Math.PI / 2)
    await swipe(0, -165)
    await page.keyboard.press('q')
    await expect.poll(heading).toBe(0)
    expect(await profile()).toMatchObject({ x: original.x, z: original.z })
    await input.detach()
  })
})

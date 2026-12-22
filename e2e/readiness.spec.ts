import { expect, test } from '@playwright/test'

test('WebGL 2 を使えないときは対処方法を表示して入室を止める', async ({ page }) => {
  await page.addInitScript(() => {
    const context = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      options?: unknown,
    ) {
      if (type === 'webgl2') return null
      return Reflect.apply(context, this, [type, options])
    } as typeof context
  })
  await page.goto('/?ready')
  await expect(page.getByText(/WebGL 2/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'オフィスに入る' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'ログアウト' })).toBeVisible()
})

test('保存した機器がないときは他のマイクに切り替えず、選び直す方法を伝える', async ({
  page,
  baseURL,
}) => {
  const session = (await (await page.request.get('/api/session')).json()).user
  const settings = { ...session.settings, mic: 'missing-mic' }
  const saved = await page.request.patch('/api/profile', {
    headers: { Origin: new URL(baseURL!).origin },
    data: { settings },
  })
  expect(saved.ok()).toBe(true)
  await page.goto('/?ready')
  const mic = page.getByRole('button', { name: 'マイクをオン', exact: true })
  await expect(page.locator('select[name=mic]')).toHaveValue('missing-mic')
  await mic.click()
  await expect(page.getByText(/マイクが見つかりません/)).toBeVisible()
  await expect(mic).toBeVisible()
  await page.locator('select[name=mic]').selectOption('')
  await mic.click()
  await expect(page.getByRole('button', { name: 'マイクをオフ' })).toBeVisible()
})

test('機器の許可が得られなくても入室はでき、ブラウザの設定を案内する', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('denied', 'NotAllowedError')
    }
  })
  await page.goto('/?ready')
  await page.getByRole('button', { name: 'カメラをオン' }).click()
  await expect(page.getByText(/サイト設定/)).toBeVisible()
  await page.getByRole('button', { name: 'オフィスに入る' }).click()
  await expect(page.locator('.link-state.live')).toBeVisible()
  await expect(page.getByRole('button', { name: 'カメラをオン' })).toBeVisible()
})

test('入室時の設定保存がタイムアウトしたら、再試行で入室できる', async ({ page }) => {
  await page.goto('/?ready')
  const enter = page.getByRole('button', { name: 'オフィスに入る' })
  await expect(enter).toBeVisible()
  await page.evaluate(() => {
    const request = window.fetch
    const timeout = AbortSignal.timeout
    // Expire only the first save. The next request must use a fresh signal.
    AbortSignal.timeout = () => timeout(0)
    window.fetch = async (url, init) => {
      if (url !== '/api/profile') return request(url, init)
      window.fetch = request
      AbortSignal.timeout = timeout
      const signal = init?.signal
      if (!signal) throw Error('タイムアウトがありません')
      signal.throwIfAborted()
      return new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    }
  })
  await enter.click()
  await expect(page.locator('#notice')).toContainText('応答がありません')
  await enter.click()
  await expect(page.locator('.link-state.live')).toBeVisible()
})

test('ログアウト通信の完了前にカメラを止め、失敗時は再試行できる', async ({ page }) => {
  await page.goto('/?ready')
  await page.getByRole('button', { name: 'カメラをオン' }).click()
  const video = page.locator('#preview video')
  await expect(video).toBeVisible()
  const track = await video.evaluateHandle(
    (el) => ((el as HTMLVideoElement).srcObject as MediaStream).getVideoTracks()[0],
  )
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(
    '**/api/logout',
    async (route) => {
      await gate
      await route.abort()
    },
    { times: 1 },
  )
  try {
    await page.getByRole('button', { name: 'ログアウト' }).click()
    await expect(page.getByText('ログアウトしています…')).toBeVisible()
    expect(await track.evaluate((t) => t.readyState)).toBe('ended')
    await expect(video).toHaveCount(0)
  } finally {
    release()
    await track.dispose()
  }
  await expect(page.getByText('ログアウトを確認できませんでした')).toBeVisible()
  await page.getByRole('button', { name: 'もう一度ログアウト' }).click()
  await expect(page.getByRole('link', { name: 'デモにログイン' })).toBeVisible()
  expect((await (await page.request.get('/api/session')).json()).user).toBeNull()
})

test('ログアウト後にアバター保存の応答が届いても次の保存を送らず入室画面を開き直さない', async ({
  page,
}) => {
  await page.goto('/?ready')
  await page.getByRole('button', { name: '見た目を変更' }).click()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let saved!: () => void
  const sent = new Promise<void>((resolve) => {
    saved = resolve
  })
  let writes = 0
  await page.route('**/api/profile', async (route) => {
    writes++
    const response = await route.fetch()
    saved()
    await gate
    await route.fulfill({ response })
  })
  const login = page.getByRole('link', { name: 'デモにログイン' })
  try {
    await page.getByRole('button', { name: '保存' }).click()
    await sent
    await page.getByRole('textbox', { name: '表示名' }).fill('未送信の名前')
    await page.getByRole('button', { name: '保存' }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'ログアウト' }).click()
    await expect(login).toBeVisible()
  } finally {
    release()
  }
  // Wait for the entire submission queue, including the cancelled write.
  await page.evaluate(async (url) => {
    const forms: typeof import('../src/forms') = await import(url)
    await forms.avatarWrite
  }, '/src/forms.ts')
  expect(writes).toBe(1)
  await expect(login).toBeVisible()
  await expect(page.locator('#preview')).toHaveCount(0)
})

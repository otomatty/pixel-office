import { expect, test } from '@playwright/test'

test('機器の許可待ちに切り替えた場合は最新の要求だけを使い、離席時には全て停止する', async ({
  page,
}) => {
  await page.goto('/?ready')
  await expect(page.getByRole('button', { name: 'オフィスに入る' })).toBeVisible()
  const result = await page.evaluate(async (url) => {
    const { OfficeMedia } = await import(url)
    const pending: ((stream: MediaStream) => void)[] = []
    navigator.mediaDevices.getUserMedia = () => new Promise((resolve) => pending.push(resolve))
    const media = new OfficeMedia({ send() {}, change() {}, error() {} })
    try {
      const a = media.toggle('camera', 'a')
      const b = media.switchDevice('camera', 'b')
      if (pending.length !== 2) throw Error('Device switch ignored')
      const capture = () => document.createElement('canvas').captureStream()
      const first = capture(),
        second = capture(),
        last = capture()
      pending[1](second)
      await b
      pending[0](first)
      await a
      const selected = media.preview === second
      const c = media.switchDevice('camera', 'c')
      media.stopDevices()
      pending[2](last)
      await c
      return {
        selected,
        active: media.camera,
        states: [first, second, last].map((s) => s.getTracks()[0].readyState),
      }
    } finally {
      media.dispose()
    }
  }, '/src/media.ts')
  expect(result).toEqual({ selected: true, active: false, states: ['ended', 'ended', 'ended'] })
})

test('連続保存で最後の画質とズーム、チャット、取得できない機器IDを維持する', async ({ page }) => {
  const initial = await page.request.get('/api/session')
  const session = await initial.json()
  const settings = { ...session.user.settings, mic: 'saved-mic', camera: 'saved-camera' }
  const origin = new URL(initial.url()).origin
  await page.addInitScript(() => {
    navigator.mediaDevices.enumerateDevices = async () => []
  })
  const saved = await page.request.patch('/api/profile', {
    headers: { Origin: origin },
    data: { settings },
  })
  expect(saved.ok()).toBeTruthy()
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('設定').click()
  await page.locator('select[name=quality]').selectOption('low')
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(
    '**/api/profile',
    async (route) => {
      const response = await route.fetch()
      await gate
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  const request = page.waitForRequest('**/api/profile')
  await button('保存').click()
  await request
  try {
    await button('閉じる').click()
    await button('設定').click()
    await page.locator('select[name=quality]').selectOption('high')
    await button('保存').click()
    await button('閉じる').click()
    await button('拡大').click()
    await button('チャット').click()
  } finally {
    release()
  }
  await expect
    .poll(async () => (await (await page.request.get('/api/session')).json()).user.settings)
    .toMatchObject({
      mic: 'saved-mic',
      camera: 'saved-camera',
      distance: settings.distance - 3,
      quality: 'high',
    })
  await expect(page.locator('#compose')).toBeVisible()
})

test('入室の保存中にログアウトしても再入室しない', async ({ page }) => {
  await page.goto('/?ready')
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/profile', async (route) => {
    const response = await route.fetch()
    await gate
    await route.fulfill({ response })
  })
  const request = page.waitForRequest('**/api/profile')
  await page.getByRole('button', { name: 'オフィスに入る' }).click()
  await request
  await page.getByRole('button', { name: 'ログアウト' }).click()
  await expect(page.getByRole('link', { name: 'デモにログイン' })).toBeVisible()
  const response = page.waitForResponse('**/api/profile')
  release()
  await (await response).finished()
  await expect(page.getByRole('link', { name: 'デモにログイン' })).toBeVisible()
  await expect(page.locator('#videos')).toHaveCount(0)
})

test('保存に失敗したら確定済みの画質に戻し、HTMLエラーでも再試行を案内する', async ({ page }) => {
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const quality = page.locator('select[name=quality]')
  await button('設定').click()
  const before = await quality.inputValue()
  await quality.selectOption('low')
  await page.route(
    '**/api/profile',
    (route) =>
      route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad Gateway</h1>' }),
    { times: 1 },
  )
  await button('保存').click()
  await expect(page.locator('#notice')).toContainText('もう一度お試しください')
  await button('閉じる').click()
  await button('設定').click()
  await expect(quality).toHaveValue(before)
})

test('終了済みの入力と退室後に許可された画面共有を公開しない', async ({ page }) => {
  await page.goto('/?ready')
  await expect(page.locator('#preview')).toBeAttached()
  const result = await page.evaluate(async (url) => {
    const { OfficeMedia } = await import(url)
    const requests: boolean[] = []
    const errors: string[] = []
    const media = new OfficeMedia({
      send() {},
      change() {},
      error(message: string) {
        errors.push(message)
      },
      requestShare(_request: number, active: boolean) {
        requests.push(active)
        return true
      },
    })
    const capture = () => document.createElement('canvas').captureStream()
    const camera = capture()
    camera.getTracks()[0].stop()
    navigator.mediaDevices.getUserMedia = async () => camera
    await media.toggle('camera')
    let allow!: (stream: MediaStream) => void
    navigator.mediaDevices.getDisplayMedia = () =>
      new Promise((resolve) => {
        allow = resolve
      })
    const pending = media.toggle('share')
    media.dispose()
    const screen = capture()
    allow(screen)
    await pending
    return {
      requests,
      errors,
      camera: media.camera,
      share: media.share,
      status: screen.getTracks()[0].readyState,
    }
  }, '/src/media.ts')
  expect(result).toEqual({
    requests: [],
    errors: [expect.stringContaining('カメラ')],
    camera: false,
    share: false,
    status: 'ended',
  })
})

test('再接続後は古い共有ピッカーの結果を破棄し、新しい画面だけを共有する', async ({ page }) => {
  await page.goto('/?ready')
  await expect(page.locator('#preview')).toBeAttached()
  const result = await page.evaluate(async (url) => {
    const { OfficeMedia } = await import(url)
    const pickers: ((stream: MediaStream) => void)[] = []
    navigator.mediaDevices.getDisplayMedia = () => new Promise((resolve) => pickers.push(resolve))
    const requests: number[] = []
    const media = new OfficeMedia({
      send() {},
      change() {},
      error() {},
      requestShare(request: number, active: boolean) {
        if (active) requests.push(request)
        return true
      },
    })
    try {
      const first = media.toggle('share')
      media.leave()
      const second = media.toggle('share')
      if (pickers.length !== 2) throw Error('Missing display picker after reconnect')
      const old = document.createElement('canvas').captureStream()
      const current = document.createElement('canvas').captureStream()
      pickers[0](old)
      await first
      const before = {
        requests: requests.length,
        active: media.share,
        old: old.getTracks()[0].readyState,
      }
      pickers[1](current)
      await second
      const awaitingApproval = !media.sharing
      media.shareResult(requests[0], true)
      return {
        before,
        requests: requests.length,
        awaitingApproval,
        current: current.getTracks()[0].readyState,
        shared: media.sharing && media.screen === current,
      }
    } finally {
      media.dispose()
    }
  }, '/src/media.ts')
  expect(result).toEqual({
    before: { requests: 0, active: false, old: 'ended' },
    requests: 1,
    awaitingApproval: true,
    current: 'live',
    shared: true,
  })
})

for (const kind of ['mic', 'camera'] as const) {
  test('機器の変更中に接続を失った場合、古い入力を自動で再送しない ' + kind, async ({ page }) => {
    await page.goto('/?ready')
    await expect(page.locator('#preview')).toBeAttached()
    const result = await page.evaluate(
      async ({ url, kind }) => {
        const { LocalDevices } = await import(url)
        const devices = new LocalDevices(
          {
            requestShare: () => false,
            error: (reason: string) => {
              throw Error(reason)
            },
          },
          () => {},
          () => {},
        )
        const audio = new AudioContext()
        const capture = () =>
          kind === 'mic'
            ? audio.createMediaStreamDestination().stream
            : document.createElement('canvas').captureStream()
        const first = capture()
        const next = capture()
        const original = navigator.mediaDevices.getUserMedia
        try {
          navigator.mediaDevices.getUserMedia = async () => first
          await devices.toggle(kind, 'A')
          devices.leave()
          if (devices.live[kind] !== first || first.getTracks()[0].readyState !== 'live')
            throw Error('通常の再接続で選択中の機器を維持できません')
          let finish!: () => void
          navigator.mediaDevices.getUserMedia = () =>
            new Promise<MediaStream>((resolve) => {
              finish = () => resolve(next)
            })
          const switching = devices.switchDevice(kind, 'B')
          const whileSwitching = first.getTracks()[0].readyState
          devices.leave()
          finish()
          await switching
          return {
            whileSwitching,
            active: !!devices.live[kind],
            oldState: first.getTracks()[0].readyState,
            delayedState: next.getTracks()[0].readyState,
          }
        } finally {
          navigator.mediaDevices.getUserMedia = original
          devices.dispose()
          for (const track of [...first.getTracks(), ...next.getTracks()]) track.stop()
          await audio.close()
        }
      },
      { url: '/src/devices.ts', kind },
    )
    expect(result).toEqual({
      whileSwitching: 'ended',
      active: false,
      oldState: 'ended',
      delayedState: 'ended',
    })
  })
}

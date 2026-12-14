import { expect, test } from '@playwright/test'
import { openDiagnostics } from './diagnostics'

test('診断を開いた間だけフレームと通信量を測り、静止中はフロアを描き直さない', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 620 })
  await page.clock.setFixedTime(new Date('2026-05-01T12:00:00Z'))
  const modules: string[] = []
  const sent: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (/^\/src\/(metrics|diagnostics)\.(ts|css)$/.test(path)) modules.push(path)
  })
  page.on('websocket', (ws) => {
    if (new URL(ws.url()).pathname === '/api/ws')
      ws.on('framesent', (event) => {
        sent.push(JSON.parse(String(event.payload)).type)
      })
  })
  await page.goto('/')
  await expect(page.locator('.link-state.live')).toBeVisible()
  await expect(page.locator('canvas[data-camera-settled]')).toHaveCount(1)
  expect(modules).toEqual([])
  const baseline = sent.length
  const panel = await openDiagnostics(page)
  const stat = (name: string) => panel.locator('[data-stat="' + name + '"]')
  expect(modules).toContain('/src/diagnostics.ts')
  await expect(stat('links')).toHaveText('0 / 0 接続')
  await expect(stat('fps')).toHaveText('待機中')
  await expect(stat('draws')).toHaveText('—')
  expect(sent.slice(baseline).filter((type) => type !== 'ping')).toEqual([])
  await panel.getByRole('button', { name: '診断を折りたたむ' }).click()
  await expect(stat('summary')).toHaveText('待機中')
  await expect(stat('fps')).toBeHidden()
  await panel.getByRole('button', { name: '診断を展開' }).click()
  await page.keyboard.down('w')
  try {
    await expect(stat('fps')).toHaveText(/^\d+\.\d$/)
    await expect(stat('duration')).toHaveText(/ms$/)
    await expect(stat('ws-up')).toHaveText(/^[1-9].* B\/s$/)
  } finally {
    await page.keyboard.up('w')
  }
  await expect(stat('draws')).toHaveText(/^[1-9][\d,]+$/)
  await expect(stat('triangles')).toHaveText(/^[1-9][\d,]+$/)
  await expect(stat('resolution')).toHaveText(/^\d+ × \d+$/)
  await expect(stat('fps')).toHaveText('待機中')
  await page.getByRole('button', { name: 'リアクション', exact: true }).click()
  await page.getByRole('button', { name: '👏' }).click()
  await expect(stat('ws-down')).toHaveText(/^[1-9].* B\/s$/)
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
})

test('診断にはエラーの種類と時刻だけを残し、終了・退出時に消去する', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 })
  const leaks: string[] = []
  const mark = 'diagnostics-test-message'
  page.on('request', (req) => {
    if (req.url().includes(mark) || req.postData()?.includes(mark)) leaks.push('http')
  })
  page.on('websocket', (ws) =>
    ws.on('framesent', (event) => {
      if (String(event.payload).includes(mark)) leaks.push('websocket')
    }),
  )
  await page.goto('/')
  const panel = await openDiagnostics(page)
  await page.evaluate((privateText) => {
    for (let i = 0; i < 4; i++)
      window.dispatchEvent(new ErrorEvent('error', { message: privateText }))
    window.dispatchEvent(
      new PromiseRejectionEvent('unhandledrejection', {
        promise: Promise.resolve(),
        reason: privateText,
      }),
    )
  }, mark)
  await expect(panel.locator('li')).toHaveCount(3)
  await expect(panel.locator('li').first()).toContainText('非同期処理')
  await expect(panel.locator('[data-stat=errors]')).toHaveText('5 件')
  await expect(panel).not.toContainText(mark)
  await expect(panel).toBeInViewport({ ratio: 1 })
  for (const size of [
    { width: 390, height: 740 },
    { width: 640, height: 360 },
    { width: 800, height: 500 },
  ]) {
    await page.setViewportSize(size)
    await expect(page.getByRole('button', { name: '拡大' })).toBeVisible()
    const zoom = await page.locator('.zoom').boundingBox()
    const bounds = await panel.boundingBox()
    expect(bounds!.y + bounds!.height).toBeLessThan(zoom!.y)
  }
  await panel.getByRole('button', { name: '診断を終了' }).click()
  await expect(panel).toHaveCount(0)
  await openDiagnostics(page)
  await expect(panel.locator('[data-stat=errors]')).toHaveText('0 件')
  await expect(panel.locator('li')).toHaveCount(0)
  await page.getByRole('button', { name: '退出', exact: true }).click()
  await page.getByRole('button', { name: '退出する' }).click()
  await expect(page.locator('#preview')).toBeAttached()
  await expect(panel).toHaveCount(0)
  expect(leaks).toEqual([])
})

test('バックグラウンドと診断終了時に計測を解除し、遅れた WebRTC 統計を捨てる', async ({ page }) => {
  await page.goto('/?ready')
  await expect(page.locator('#preview')).toBeAttached()
  const result = await page.evaluate(async (url) => {
    const { Diagnostics } = await import(url)
    const enabled: boolean[] = []
    const traffic: boolean[] = []
    const pending: ((data: RTCStatsReport) => void)[] = []
    const view = {
      observeFrames(record?: unknown) {
        enabled.push(!!record)
      },
    }
    const socket = {
      observeTraffic(record?: unknown) {
        traffic.push(!!record)
      },
    }
    const media = {
      statsSources: () => [
        {
          connectionState: 'connected',
          getStats: () => new Promise<RTCStatsReport>((resolve) => pending.push(resolve)),
        },
      ],
    }
    const visibility = (hidden: boolean) => {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    const diagnostics = new Diagnostics(view, media, socket)
    visibility(true)
    diagnostics.error('media')
    visibility(false)
    const panel = document.querySelector('#diagnostics')!
    const late = new Map([['old', { id: 'old', type: 'remote-inbound-rtp', roundTripTime: 0.85 }]])
    pending[0](late)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const old = panel.querySelector('[data-stat=rtt]')!.textContent
    const errors = panel.querySelector('[data-stat=errors]')!.textContent
    diagnostics.dispose()
    pending[1](late)
    await new Promise((resolve) => setTimeout(resolve, 0))
    visibility(true)
    visibility(false)
    Reflect.deleteProperty(document, 'hidden')
    return {
      enabled,
      traffic,
      requests: pending.length,
      old,
      errors,
      after: panel.querySelector('[data-stat=rtt]')!.textContent,
    }
  }, '/src/diagnostics.ts')
  expect(result).toEqual({
    enabled: [true, false, true, false],
    traffic: [true, false, true, false],
    requests: 2,
    old: '—',
    errors: '0 件',
    after: '—',
  })
})

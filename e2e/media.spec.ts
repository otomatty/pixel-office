import { test, expect, type Page } from '@playwright/test'
import { openDiagnostics } from './diagnostics'

async function setup(page: Page) {
  await page.setViewportSize({ width: 800, height: 500 })
  // Keep test relay credentials out of the app config and of test output.
  const servers = process.env.MEDIA_TEST_ICE_SERVERS
  if (servers) {
    await page.route('**/api/session', async (route) => {
      const response = await route.fetch()
      const session = await response.json()
      await route.fulfill({ response, json: { ...session, iceServers: JSON.parse(servers) } })
    })
  }
  await page.addInitScript((relayOnly) => {
    const Peer = window.RTCPeerConnection
    const peers: RTCPeerConnection[] = []
    const Audio = window.AudioContext
    const contexts: AudioContext[] = []
    Object.assign(window, { peers, contexts })
    window.AudioContext = class extends Audio {
      constructor(options?: AudioContextOptions) {
        super(options)
        contexts.push(this)
      }
    }
    window.RTCPeerConnection = class extends Peer {
      constructor(config?: RTCConfiguration) {
        super(relayOnly ? { ...config, iceTransportPolicy: 'relay' } : config)
        peers.push(this)
      }
      override getStats(selector?: MediaStreamTrack | null) {
        document.body.dataset.statsCalls = String(Number(document.body.dataset.statsCalls ?? 0) + 1)
        return super.getStats(selector)
      }
    }
  }, !!servers)
}

type TestWindow = Window & { peers: RTCPeerConnection[]; contexts: AudioContext[] }

const audioState = (page: Page) =>
  page.evaluate(() => (window as unknown as TestWindow).contexts.at(-1)?.state)

test('音声処理の休止中でもテスト音とマイク入力を再開し、使用後は再び休止する', async ({ page }) => {
  await setup(page)
  await page.goto('/?ready')
  const speaker = page.getByRole('button', { name: 'テスト音を再生' })
  await speaker.click()
  await expect.poll(() => audioState(page)).toBe('suspended')
  const position = () =>
    page.evaluate(() => (window as unknown as TestWindow).contexts[0].currentTime)
  const before = await position()
  await speaker.click()
  await expect.poll(position).toBeGreaterThan(before + 0.65)
  await expect.poll(() => audioState(page)).toBe('suspended')
  await page.getByRole('button', { name: 'マイクをオン', exact: true }).click()
  await expect.poll(() => audioState(page)).toBe('running')
  await expect.poll(position).toBeGreaterThan(before + 4)
  await page.getByRole('button', { name: 'マイクをオフ' }).click()
  await expect.poll(() => audioState(page)).toBe('suspended')
})

test('@relay 近くの2人でカメラ・画面共有・音声を開始し、通信を停止できる', async ({
  page,
  browser,
  baseURL,
}) => {
  const viewer = await browser.newPage({ baseURL })
  try {
    await Promise.all([setup(page), setup(viewer)])
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        value: { saveData: true },
      })
    })
    let grant: (() => void) | undefined
    await page.routeWebSocket('**/api/ws*', (socket) => {
      const server = socket.connectToServer()
      server.onMessage((data) => {
        const event = JSON.parse(String(data))
        if (event.type === 'share' && event.accepted) grant = () => socket.send(data)
        else socket.send(data)
      })
    })
    await Promise.all([page.goto('/'), viewer.goto('/')])
    await expect(viewer.getByRole('button', { name: 'マイクをオン', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'カメラをオン', exact: true }).click()
    const video = viewer.locator('video.remote-video').first()
    await expect
      .poll(() =>
        viewer.evaluate(() => {
          const pc = (window as unknown as TestWindow).peers.at(-1)
          return (
            !!pc?.remoteDescription &&
            pc.signalingState === 'stable' &&
            pc.iceGatheringState === 'complete'
          )
        }),
      )
      .toBeTruthy()

    const candidate = await viewer.evaluate(() =>
      (window as unknown as TestWindow).peers
        .at(-1)
        ?.localDescription?.sdp.includes('a=candidate:'),
    )
    test.skip(
      !process.env.CI && !candidate && !process.env.MEDIA_TEST_ICE_SERVERS,
      'ICE 候補なし。受信確認には TCP TURN を設定してください。',
    )
    await expect(video).toBeAttached()
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).videoWidth))
      .toBeGreaterThan(0)

    // Switch data saving off during the call. The existing link should
    // recover its normal budget without renegotiation or a new device.
    const encoding = () =>
      page.evaluate(() => {
        const peers = (window as unknown as TestWindow).peers
        const camera = peers.at(-1)!.getTransceivers()[1].sender
        const { maxBitrate, maxFramerate } = camera.getParameters().encodings[0]
        return { maxBitrate, maxFramerate, connections: peers.length }
      })
    await expect.poll(encoding).toEqual({ maxBitrate: 80000, maxFramerate: 8, connections: 1 })
    await page.evaluate(() => {
      const pc = (window as unknown as TestWindow).peers.at(-1)!
      const camera = pc.getTransceivers()[1].sender
      const apply = camera.setParameters.bind(camera)
      camera.setParameters = (params) => {
        if (!document.body.dataset.rejected) {
          document.body.dataset.rejected = 'yes'
          return Promise.reject(new DOMException('Transient failure', 'OperationError'))
        }
        return apply(params)
      }
      Object.defineProperty(navigator, 'connection', { value: { saveData: false } })
    })
    await expect(page.locator('body')).toHaveAttribute('data-rejected', 'yes')
    await expect.poll(encoding).toEqual({ maxBitrate: 160000, maxFramerate: 15, connections: 1 })

    // Both ends already have a live call. Inspect it without adding links
    // or polling stats before opt-in and after the diagnostic panel closes.
    await expect(page.locator('body')).not.toHaveAttribute('data-stats-calls')
    await expect(viewer.locator('body')).not.toHaveAttribute('data-stats-calls')
    const [senderStats, receiverStats] = await Promise.all([
      openDiagnostics(page),
      openDiagnostics(viewer),
    ])
    await expect(senderStats.locator('[data-stat=links]')).toHaveText('1 / 1 接続')
    await expect(senderStats.locator('[data-stat=rtc-up]')).toHaveText(/^[1-9].* kbit\/s$/)
    await expect(receiverStats.locator('[data-stat=rtc-down]')).toHaveText(/^[1-9].* kbit\/s$/)
    await expect(receiverStats.locator('[data-stat=loss]')).toHaveText(/%$/)
    await expect(receiverStats.locator('[data-stat=rtt]')).toHaveText(/ms$/)
    await Promise.all([page.keyboard.press('Escape'), viewer.keyboard.press('Escape')])
    await expect(senderStats).toHaveCount(0)
    await expect(receiverStats).toHaveCount(0)
    const calls = await page.locator('body').getAttribute('data-stats-calls')
    expect(calls).toBeTruthy()

    const stream = await video.evaluateHandle((el) => (el as HTMLVideoElement).srcObject)
    const rename = await page.request.patch('/api/profile', {
      headers: { Origin: new URL(page.url()).origin },
      data: { name: 'A & B' },
    })
    expect(rename.ok()).toBeTruthy()
    await expect(viewer.locator('.tile span')).toHaveText('A & B')
    expect(
      await video.evaluate(
        (el, previous) => (el as HTMLVideoElement).srcObject === previous,
        stream,
      ),
    ).toBe(true)
    await stream.dispose()
    await video.click()
    await expect(viewer.getByRole('dialog', { name: 'A & B' })).toBeVisible()
    await viewer.keyboard.press('Escape')
    await page.getByRole('button', { name: '画面共有を開始', exact: true }).click()
    await expect.poll(() => !!grant).toBe(true)
    const shared = viewer.locator('.tile.screen video.remote-video')
    await expect(page.locator('.tile.screen span')).toContainText('確認中')
    expect(
      await page.evaluate(
        () => (window as unknown as TestWindow).peers.at(-1)!.getTransceivers()[2].sender.track,
      ),
    ).toBeNull()
    await expect(shared).toBeHidden()
    grant!()
    await expect(page.locator('.tile.screen span')).toContainText('画面共有')
    await expect(shared).toBeVisible()
    await shared.click()
    const enlarged = viewer.locator('#panel video')
    await expect(enlarged).toBeVisible()
    await expect
      .poll(() => enlarged.evaluate((el) => (el as HTMLVideoElement).videoWidth))
      .toBeGreaterThan(0)
    await page.getByRole('button', { name: '画面共有を停止', exact: true }).click()
    await expect(shared).toHaveCount(0)
    await expect(enlarged).toHaveCount(0)
    await expect.poll(() => audioState(viewer)).toBe('suspended')
    await page.getByRole('button', { name: 'マイクをオン', exact: true }).click()
    await expect(page.getByRole('button', { name: 'マイクをオフ', exact: true })).toBeVisible()
    await expect.poll(() => audioState(viewer)).toBe('running')
    await expect
      .poll(() =>
        viewer.evaluate(async () => {
          const pc = (window as unknown as TestWindow).peers.at(-1)!
          const report = await pc.getStats()
          return Array.from(report.values()).some(
            (row) => row.type === 'inbound-rtp' && row.kind === 'audio' && row.packetsReceived > 0,
          )
        }),
      )
      .toBeTruthy()
    await expect(page.locator('body')).toHaveAttribute('data-stats-calls', calls!)
    expect((await encoding()).connections).toBe(1)
    await page.getByRole('button', { name: 'カメラをオフ', exact: true }).click()
    await expect(video).toHaveCount(0)
    await page.getByRole('button', { name: 'マイクをオフ', exact: true }).click()
    await expect.poll(() => audioState(viewer)).toBe('suspended')
    await expect
      .poll(() =>
        viewer.evaluate(() =>
          (window as unknown as TestWindow).peers.every((pc) => pc.connectionState === 'closed'),
        ),
      )
      .toBe(true)
  } finally {
    await viewer.close()
  }
})

test('切断で画面共有を停止し、取り消した共有の許可は次の共有に使わない', async ({ page }) => {
  await page.goto('/?ready')
  await expect(page.locator('#preview')).toBeAttached()
  const result = await page.evaluate(async (url) => {
    const { OfficeMedia } = await import(url)
    const requests: number[] = []
    navigator.mediaDevices.getDisplayMedia = async () =>
      document.createElement('canvas').captureStream()
    const media = new OfficeMedia({
      send() {},
      error() {},
      change() {},
      requestShare(request: number, active: boolean) {
        if (active) requests.push(request)
        return true
      },
    })
    try {
      await media.toggle('share')
      await media.toggle('share')
      await media.toggle('share')
      media.shareResult(requests[0], true)
      const stale = media.sharing
      media.shareResult(requests[1], true)
      const granted = media.sharing
      const track = media.screen.getTracks()[0]
      media.leave()
      return { stale, granted, active: media.share, track: track.readyState }
    } finally {
      media.dispose()
    }
  }, '/src/media.ts')
  expect(result).toEqual({ stale: false, granted: true, active: false, track: 'ended' })
})

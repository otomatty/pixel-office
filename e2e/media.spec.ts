import { test, expect, type Page } from '@playwright/test'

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
  await page.addInitScript(() => {
    const Peer = window.RTCPeerConnection
    const peers: RTCPeerConnection[] = []
    Object.assign(window, { peers })
    window.RTCPeerConnection = class extends Peer {
      constructor(config?: RTCConfiguration) {
        super(config)
        peers.push(this)
      }
    }
  })
}

type TestWindow = Window & { peers: RTCPeerConnection[] }

test('近くの2人でカメラ・画面共有・音声を開始し、通信を停止できる', async ({
  page,
  browser,
  baseURL,
}) => {
  const viewer = await browser.newPage({ baseURL })
  try {
    await Promise.all([setup(page), setup(viewer)])
    await Promise.all([page.goto('/'), viewer.goto('/')])
    await expect(viewer.getByRole('button', { name: 'マイクをオン', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'カメラをオン', exact: true }).click()
    const video = viewer.locator('video.remote-video').first()
    await expect(video).toBeAttached()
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
    const checkPackets = candidate || !!process.env.MEDIA_TEST_ICE_SERVERS
    if (checkPackets) {
      await expect
        .poll(() => video.evaluate((el) => (el as HTMLVideoElement).videoWidth))
        .toBeGreaterThan(0)
    } else {
      test.info().annotations.push({
        type: '未検証',
        description: 'ICE 候補なし。音声と映像の受信確認には TCP TURN を設定してください。',
      })
    }

    await page.getByRole('button', { name: '画面共有を開始', exact: true }).click()
    const shared = viewer.locator('.tile.screen video.remote-video')
    await expect(shared).toBeVisible()
    await shared.click()
    const enlarged = viewer.locator('#panel video')
    await expect(enlarged).toBeVisible()
    if (checkPackets) {
      await expect
        .poll(() => enlarged.evaluate((el) => (el as HTMLVideoElement).videoWidth))
        .toBeGreaterThan(0)
    }
    await page.getByRole('button', { name: '画面共有を停止', exact: true }).click()
    await expect(shared).toHaveCount(0)
    await expect(enlarged).toHaveCount(0)
    await page.getByRole('button', { name: 'マイクをオン', exact: true }).click()
    await expect(page.getByRole('button', { name: 'マイクをオフ', exact: true })).toBeVisible()
    if (checkPackets) {
      await expect
        .poll(() =>
          viewer.evaluate(async () => {
            const pc = (window as unknown as TestWindow).peers.at(-1)!
            const report = await pc.getStats()
            return Array.from(report.values()).some(
              (row) =>
                row.type === 'inbound-rtp' && row.kind === 'audio' && row.packetsReceived > 0,
            )
          }),
        )
        .toBeTruthy()
    }
    await page.getByRole('button', { name: 'カメラをオフ', exact: true }).click()
    await expect(video).toHaveCount(0)
    await page.getByRole('button', { name: 'マイクをオフ', exact: true }).click()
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

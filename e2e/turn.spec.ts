import { expect, test, type Page } from '@playwright/test'
import { openDiagnostics } from './diagnostics'

async function enableTurn(page: Page) {
  await page.route('**/api/session', async (route) => {
    const response = await route.fetch()
    const session = await response.json()
    await route.fulfill({ response, json: { ...session, turnEnabled: true } })
  })
}

test('診断の表示だけでは発行せず、取得障害ではキーやエラー本文を表示しない', async ({ page }) => {
  await enableTurn(page)
  let calls = 0
  await page.route('**/api/turn', async (route) => {
    calls++
    expect(route.request().method()).toBe('POST')
    expect(route.request().headers()['x-pixel-account']).toBeTruthy()
    await route.fulfill({ status: 503, json: { error: 'private-provider-error' } })
  })
  await page.goto('/')
  await expect(page.locator('.link-state.live')).toBeVisible()
  const panel = await openDiagnostics(page)
  const check = panel.getByRole('button', { name: 'TURN 接続テスト' })
  await expect(panel.locator('[data-stat=turn]')).toHaveText('未取得')
  expect(calls).toBe(0)
  await check.click()
  await expect(panel.getByRole('status')).toContainText('取得できません')
  await expect(panel.locator('[data-stat=turn]')).toHaveText('取得失敗')
  await expect(page.locator('body')).not.toContainText('private-provider-error')
  await check.click()
  expect(calls).toBe(1)
  await expect(page.locator('.link-state.live')).toBeVisible()
  await expect(page.getByRole('button', { name: 'マイクをオン', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'カメラをオン', exact: true })).toBeVisible()
})

test('診断の中断時にはテスト用の2接続を解放し、直接接続への切り替えを許さない', async ({
  page,
}) => {
  await enableTurn(page)
  await page.route('**/api/turn', (route) =>
    route.fulfill({
      json: {
        expiresIn: 3600,
        iceServers: [{ urls: ['turn:127.0.0.1:3478'], username: 'mock', credential: 'test' }],
      },
    }),
  )
  await page.addInitScript(() => {
    const Peer = window.RTCPeerConnection
    window.RTCPeerConnection = class extends Peer {
      constructor(config?: RTCConfiguration) {
        super(config)
        document.body.dataset.policies =
          (document.body.dataset.policies || '') + config?.iceTransportPolicy
      }
      override close() {
        super.close()
        document.body.dataset.closed = String(1 + Number(document.body.dataset.closed || 0))
      }
    }
  })
  await page.goto('/')
  const panel = await openDiagnostics(page)
  const check = panel.getByRole('button', { name: 'TURN 接続テスト' })
  await check.click()
  await expect(page.locator('body')).toHaveAttribute('data-policies', 'relayrelay')
  await expect(check).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(page.locator('body')).toHaveAttribute('data-closed', '2')
  await expect(panel).toHaveCount(0)
})

test('認証の取得が遅い側も届いたオファーを保持し、設定を拒否されても直接接続を試せる', async ({
  page,
}) => {
  await page.goto('/?ready')
  const result = await page.evaluate(async (url) => {
    const { PeerLink } = await import(url)
    let release!: () => void
    const ready = new Promise<void>((resolve) => {
      release = resolve
    })
    let offered!: () => void, answered!: () => void
    const offer = new Promise<void>((resolve) => {
      offered = resolve
    })
    const answer = new Promise<void>((resolve) => {
      answered = resolve
    })
    const b = new PeerLink(
      'a',
      false,
      {
        send(_to: string, data: { description?: unknown }) {
          a.receive(data)
          if (data.description) answered()
        },
      },
      () => {},
      ready,
    )
    const a = new PeerLink(
      'b',
      true,
      {
        send(_to: string, data: { description?: unknown }) {
          b.receive(data)
          if (data.description) offered()
        },
      },
      () => {},
    )
    try {
      await offer
      const delayed = b.pc.remoteDescription === null
      b.updateIce([{ urls: 'invalid:' }], true)
      release()
      await answer
      return {
        delayed,
        failed: !!b.failedAt,
        answer: b.pc.localDescription?.type,
        servers: b.pc.getConfiguration().iceServers.length,
      }
    } finally {
      a.close()
      b.close()
    }
  }, '/src/peer.ts')
  expect(result).toEqual({ delayed: true, failed: false, answer: 'answer', servers: 0 })
})

test('再交渉中に重なった TURN 更新は最新の設定で一度だけ再開する', async ({ page }) => {
  await page.goto('/?ready')
  const result = await page.evaluate(async (url) => {
    const { PeerLink } = await import(url)
    const offers: RTCSessionDescriptionInit[] = []
    const remote = new RTCPeerConnection({ iceTransportPolicy: 'relay' })
    const link = new PeerLink(
      'b',
      true,
      {
        send(_to: string, { description }: { description?: RTCSessionDescriptionInit }) {
          if (description) offers.push(description)
        },
      },
      () => {},
    )
    const pc = link.pc as RTCPeerConnection
    const answer = async (restart: boolean) => {
      await remote.setRemoteDescription(offers[offers.length - 1])
      await remote.setLocalDescription()
      link.receive({ session: link.session, description: remote.localDescription, restart })
      await link.receiveQueue
    }
    try {
      // Use real SDP but no external service. Simulate the selected relay.
      pc.setConfiguration({ iceTransportPolicy: 'relay' })
      await link.receiveQueue
      await answer(false)
      Object.defineProperty(pc, 'connectionState', { value: 'connected' })
      const restarts: string[] = []
      const restart = pc.restartIce.bind(pc)
      pc.restartIce = () => {
        restarts.push(pc.getConfiguration().iceServers?.[0]?.username ?? 'initial')
        restart()
      }
      link.receive({ session: link.session, restart: true })
      await link.receiveQueue
      const pending = pc.signalingState
      for (const username of ['first', 'latest']) {
        link.updateIce([{ urls: 'turn:127.0.0.1:3478', username, credential: 'test' }], true)
        await link.receiveQueue
      }
      const before = offers.length
      await answer(true)
      if (offers.length === 3) await answer(true)
      return { pending, before, total: offers.length, restarts, final: pc.signalingState }
    } finally {
      link.close()
      remote.close()
    }
  }, '/src/peer.ts')
  expect(result).toEqual({
    pending: 'have-local-offer',
    before: 2,
    total: 3,
    restarts: ['initial', 'latest'],
    final: 'stable',
  })
})

const relayServers = process.env.MEDIA_TEST_ICE_SERVERS
if (relayServers) {
  const lease = { iceServers: JSON.parse(relayServers), expiresIn: 3600 }
  test('@relay 指定した実際の TURN を通してテストパケットが往復する', async ({ page }) => {
    await enableTurn(page)
    await page.route('**/api/turn', (route) => route.fulfill({ json: lease }))
    await page.goto('/')
    const panel = await openDiagnostics(page)
    await panel.getByRole('button', { name: 'TURN 接続テスト' }).click()
    await expect(panel.getByRole('status')).toContainText('成功', { timeout: 25000 })
  })

  test('@relay 中継中の2人が異なる時刻に認証を更新しても同じ接続で映像を受け取れる', async ({
    page,
    browser,
    baseURL,
  }) => {
    const viewer = await browser.newPage({ baseURL })
    const both = [page, viewer]
    const calls = [0, 0]
    try {
      await Promise.all(
        both.map(async (p, index) => {
          await p.setViewportSize({ width: 800, height: 560 })
          await enableTurn(p)
          await p.route('**/api/turn', async (route) => {
            calls[index]++
            await route.fulfill({ json: lease })
          })
          await p.addInitScript(() => {
            const Peer = window.RTCPeerConnection
            const peers: RTCPeerConnection[] = []
            Object.assign(window, { peers })
            window.RTCPeerConnection = class extends Peer {
              constructor(config?: RTCConfiguration) {
                super({ ...config, iceTransportPolicy: 'relay' })
                peers.push(this)
                this.addEventListener('signalingstatechange', () => {
                  if (this.signalingState === 'stable') {
                    document.body.dataset.negotiations = String(
                      Number(document.body.dataset.negotiations ?? 0) + 1,
                    )
                  }
                })
              }
            }
          })
          await p.goto('/')
          await expect(p.locator('.link-state.live')).toBeVisible()
        }),
      )
      expect(calls).toEqual([0, 0])
      await page.getByRole('button', { name: 'カメラをオン', exact: true }).click()
      await expect(page.getByRole('button', { name: 'カメラをオフ', exact: true })).toBeVisible()
      const frames = () =>
        viewer.evaluate(async () => {
          const { peers } = window as unknown as { peers: RTCPeerConnection[] }
          const pc = peers[0]
          if (peers.length !== 1 || pc.connectionState !== 'connected') return 0
          const stats = await pc.getStats()
          // The unused screen-share transceiver may precede the camera.
          let decoded = 0
          for (const stat of stats.values()) {
            if (stat.type === 'inbound-rtp' && stat.kind === 'video')
              decoded += stat.framesDecoded ?? 0
          }
          return decoded
        })
      await expect.poll(frames).toBeGreaterThan(0)
      expect(calls).toEqual([1, 1])
      const senderOffers = await page.evaluate(() => {
        const { peers } = window as unknown as { peers: RTCPeerConnection[] }
        return peers[0].localDescription?.type === 'offer'
      })
      // The answerer must ask the original offerer for a restart. Later the
      // offerer can rotate its own credentials without replacing the link.
      const order = senderOffers ? [viewer, page] : both
      for (const [i, peer] of order.entries()) {
        await peer.clock.setFixedTime(Date.now() + 3_010_000)
        for (const p of both)
          await expect(p.locator('body')).toHaveAttribute('data-negotiations', String(i + 2))
        const previous = await frames()
        await expect.poll(frames).toBeGreaterThan(previous)
      }
      expect(calls).toEqual([2, 2])
    } finally {
      await viewer.close()
    }
  })
}

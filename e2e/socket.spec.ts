import { expect, test } from '@playwright/test'

test('裏タブでタイマーが遅れた場合は応答を確認し、無応答の接続だけを作り直す', async ({ page }) => {
  await page.goto('/?ready')
  await expect(page.getByRole('button', { name: 'オフィスに入る' })).toBeVisible()
  const result = await page.evaluate(async (url) => {
    const { OfficeSocket } = await import(url)
    const original = window.WebSocket
    const clock = Date.now
    const lost: number[] = []
    const frames: string[] = []
    const measured: string[] = []
    const sockets: Silent[] = []
    class Silent {
      static OPEN = 1
      readyState = 1
      onmessage?: (event: { data: string }) => void
      onclose?: (event: { code: number }) => void
      constructor() {
        sockets.push(this)
      }
      send(payload: string) {
        frames.push(JSON.parse(payload).type)
      }
      close() {
        this.readyState = 2
      }
      emit(type: string) {
        this.onmessage?.({ data: JSON.stringify({ type }) })
      }
    }
    let now = clock()
    Date.now = () => now
    window.WebSocket = Silent as unknown as typeof WebSocket
    const socket = new OfficeSocket(
      'test',
      () => {},
      (code: number) => lost.push(code),
    )
    try {
      const check = (ms: number) => {
        now += ms
        document.dispatchEvent(new Event('visibilitychange'))
      }
      sockets[0].emit('init')
      socket.observeTraffic((direction: string, payload: string) =>
        measured.push(direction + ' ' + JSON.parse(payload).type),
      )
      check(75000)
      sockets[0].emit('pong')
      check(120000)
      const healthy = socket.connected && lost.length === 0
      // The downlink still works, but our ping never reached the server.
      check(20000)
      sockets[0].emit('update')
      check(20000)
      const disconnected = !socket.connected
      if (!disconnected) throw Error('更新の受信で応答待ちが解除されました')
      window.dispatchEvent(new Event('online'))
      sockets[1].emit('init')
      sockets[0].emit('disconnect')
      sockets[0].onclose?.({ code: 4002 })
      socket.observeTraffic()
      sockets[1].emit('pong')
      return {
        healthy,
        disconnected,
        restored: socket.connected,
        frames,
        measured,
        connections: sockets.length,
        lost: lost.length,
      }
    } finally {
      socket.dispose()
      window.WebSocket = original
      Date.now = clock
    }
  }, '/src/socket.ts')
  expect(result).toEqual({
    healthy: true,
    disconnected: true,
    restored: true,
    frames: ['ping', 'ping'],
    measured: ['send ping', 'receive pong', 'send ping', 'receive update', 'receive init'],
    connections: 2,
    lost: 1,
  })
})

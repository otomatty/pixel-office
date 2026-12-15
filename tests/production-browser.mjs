import { chromiumOptions } from './chromium.ts'
import { chromium, expect } from '@playwright/test'

// The local Worker does the OAuth exchange and sets the production cookies.
// Stop at the redirect to Google and supply only the simulated callback.
export async function smoke(origin, email, staging) {
  const browser = await chromium.launch(chromiumOptions)
  try {
    const page = await browser.newPage({ viewport: { width: 860, height: 590 } })
    const errors = []
    const diagnosticAssets = []
    let turnRequests = 0
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname
      if (path === '/api/turn') turnRequests++
      if (path.includes('/diagnostics-')) diagnosticAssets.push(path)
    })
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error' && msg.text().includes('Content Security Policy'))
        errors.push(msg.text())
    })
    page.setDefaultTimeout(40000)
    await page.goto(origin)
    const signIn = page.getByRole('link', { name: 'Google でログイン' })
    await expect(signIn).toHaveAttribute('href', '/api/login')
    const start = await page.request.get(origin + '/api/login', { maxRedirects: 0 })
    const login = new URL(start.headers().location)
    expect(login.origin).toBe('https://accounts.google.com')
    const callback = new URL(login.searchParams.get('redirect_uri'))
    expect(callback.href).toBe(origin + '/api/callback')
    callback.searchParams.set('state', login.searchParams.get('state'))
    callback.searchParams.set('code', email)
    await page.goto(callback.href)
    const button = (name) => page.getByRole('button', { name, exact: true })
    await button('次へ').click()
    const [socket] = await Promise.all([
      page.waitForEvent('websocket', (ws) => new URL(ws.url()).pathname === '/api/ws'),
      button('オフィスに入る').click(),
    ])
    await page.locator('.link-state.live').waitFor()
    await expect(page.locator('.nameplate')).toHaveCount(1)
    expect(diagnosticAssets).toEqual([])
    await button('操作ガイド').click()
    await button('パフォーマンス診断').click()
    await expect(page.locator('#diagnostics [data-stat=state]')).toHaveText('接続済み')
    expect(diagnosticAssets.some((path) => path.endsWith('.js'))).toBe(true)
    expect(turnRequests).toBe(0)
    await expect(button('TURN 接続テスト')).toHaveCount(staging ? 1 : 0)
    if (staging) {
      const stat = page.locator('#diagnostics [data-stat=turn]')
      await expect(stat).toHaveText('未取得')
      // Use the Worker provider stub, without contacting a live TURN endpoint.
      const result = await page.evaluate(async () => {
        const { user } = await (await fetch('/api/session')).json()
        const response = await fetch('/api/turn', {
          method: 'POST',
          headers: { 'X-Pixel-Account': user.id },
        })
        const data = await response.json()
        return response.ok && data.expiresIn > 0 && data.iceServers[0].username === 'test-user'
      })
      expect(result).toBe(true)
    }
    await button('診断を終了').click()
    // A local exit must finish the close handshake before a fresh visit.
    await button('退出').click()
    await Promise.all([socket.waitForEvent('close', { timeout: 5000 }), button('退出する').click()])
    await button('オフィスに入る').click()
    await page.locator('.link-state.live').waitFor()
    await expect(page.locator('.nameplate')).toHaveCount(1)
    await button('チャット').click()
    await page.getByPlaceholder('メッセージを入力').fill('本番ビルドの確認')
    await button('送信').click()
    await page.locator('article.mine:not(.pending)').waitFor()
    await button('閉じる').click()
    await button('設定').click()
    await button('ログアウト').click()
    await signIn.waitFor()
    expect(errors).toEqual([])
    console.log(
      'Production browser verified: secure cookies, login, WebGL, WebSocket close and re-entry, chat and logout.',
    )
  } finally {
    await browser.close()
  }
}

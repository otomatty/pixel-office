import { existsSync } from 'node:fs'
import { chromium, expect } from '@playwright/test'

// The local Worker does the OAuth exchange and sets the production cookies.
// Stop at the redirect to Google and supply only the simulated callback.
export async function smoke(origin, email) {
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ||
      (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    args: ['--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 860, height: 590 } })
    const errors = []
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
      'Production browser verified: secure cookies, first login, WebGL, WebSocket, chat and logout.',
    )
  } finally {
    await browser.close()
  }
}

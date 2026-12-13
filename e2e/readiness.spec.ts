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

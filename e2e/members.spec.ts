import { expect, test, type Response } from '@playwright/test'
import type { Member, Session } from '../src/types'

test('招待を受けたメンバーは管理できず、削除すると接続とセッションが無効になる', async ({
  request: admin,
  page,
  baseURL,
}) => {
  const { demo, user }: Session = await (await admin.get('/api/session')).json()
  if (!demo || !user?.admin) throw new Error('This test requires a local demo server')
  const headers = { Origin: new URL(baseURL!).origin }
  const email = crypto.randomUUID() + '@example.org'
  const denied = await admin.post('/api/members', {
    headers: { Origin: 'https://other.example.org' },
    data: { email },
  })
  expect(denied.status()).toBe(403)
  const response = await admin.post('/api/members', { headers, data: { email } })
  expect(response.status()).toBe(201)
  const { member, link }: { member: Member; link: string } = await response.json()
  expect(member.invited).toBe(true)

  const login = await page.request.get('/api/login' + new URL(link, baseURL).search, {
    maxRedirects: 0,
  })
  expect(login.headers().location).toBe('/')
  const { user: invited }: Session = await (await page.request.get('/api/session')).json()
  expect(invited).toMatchObject({ id: member.id, first: true, admin: false })
  expect((await page.request.get('/api/members')).status()).toBe(403)
  await page.goto('/')
  await expect(page.getByText('アバターを作る', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '次へ' }).click()
  await page.getByRole('button', { name: 'オフィスに入る' }).click()
  await expect(page.locator('.link-state.live')).toBeVisible()

  expect((await admin.delete('/api/members/' + member.id, { headers })).ok()).toBe(true)
  await expect(page.getByText('ログインが必要です', { exact: true })).toBeVisible()
  expect((await (await page.request.get('/api/session')).json()).user).toBeNull()
  expect(
    (await page.request.patch('/api/profile', { headers, data: { name: '再入室' } })).status(),
  ).toBe(401)
})

test('招待中のメールアドレスを検索してリンクを再表示し、招待を取り消せる', async ({ page }) => {
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const manage = async () => {
    await button('設定').click()
    await button('メンバー管理').click()
  }
  await manage()
  const email = crypto.randomUUID() + '@example.org'
  await page.getByPlaceholder('name@example.com').fill(email)
  await button('招待リンクを作成').click()
  const link = page.getByRole('textbox', { name: '招待リンク', exact: true })
  await expect(link).toBeVisible()
  const original = await link.inputValue()
  expect(new URL(original).searchParams.get('invite')).toBeTruthy()
  await button('閉じる').click()
  await manage()
  const search = page.getByRole('searchbox')
  await search.fill('absent@example.org')
  await expect(page.getByText('該当するメンバーはいません')).toBeVisible()
  await search.fill(email.toUpperCase())
  await expect(page.locator('#all-members .person')).toHaveCount(1)
  await button('招待リンクを表示').click()
  await expect(link).toHaveValue(original)
  page.once('dialog', (dialog) => dialog.accept())
  await button('招待を取り消す').click()
  await expect(link).toHaveCount(0)
  await expect(page.getByText('該当するメンバーはいません')).toBeVisible()
  const denied = await page.request.get('/api/login' + new URL(original).search, {
    maxRedirects: 0,
  })
  expect(denied.headers().location).toBe('/?denied=1')
})

test('招待の取り消し失敗時は再試行でき、応答消失時は削除済みの招待とリンクが消える', async ({
  page,
}) => {
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('設定').click()
  await button('メンバー管理').click()
  const email = crypto.randomUUID() + '@example.org'
  await page.getByPlaceholder('name@example.com').fill(email)
  await button('招待リンクを作成').click()
  const row = page.locator('#all-members .person').filter({ hasText: email })
  const link = page.getByRole('textbox', { name: '招待リンク', exact: true })
  await expect(link).toBeVisible()
  const cancel = row.getByRole('button', { name: '招待を取り消す' })
  await page.route(
    '**/api/members/*',
    (route) => route.fulfill({ status: 503, json: { error: '招待を取り消せませんでした' } }),
    { times: 1 },
  )
  page.once('dialog', (dialog) => dialog.accept())
  await cancel.click()
  await expect(page.locator('#notice')).toHaveText('招待を取り消せませんでした')
  await expect(cancel).toBeEnabled()
  await expect(link).toBeVisible()

  await page.route(
    '**/api/members/*',
    async (route) => {
      const response = await route.fetch()
      expect(response.ok()).toBe(true)
      await route.abort('timedout')
    },
    { times: 1 },
  )
  page.once('dialog', (dialog) => dialog.accept())
  await cancel.click()
  await expect(row).toHaveCount(0)
  await expect(link).toHaveCount(0)
})

test('並行削除で古い一覧の応答が遅れても、残ったメンバーの削除失敗を通知する', async ({ page }) => {
  const first = { id: 'a', name: '一人目', email: 'a@example.org', admin: false, invited: false }
  const second = { ...first, id: 'b', name: '二人目', email: 'b@example.org' }
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let reads = 0
  await page.route('**/api/members', async (route) => {
    const request = ++reads
    if (request === 2) await gate
    const members = request < 3 ? [first, second] : [{ ...first, name: '更新後の名前' }]
    await route.fulfill({ json: members })
  })
  await page.route('**/api/members/a', (route) =>
    route.fulfill({ status: 503, json: { error: '一人目の削除に失敗しました' } }),
  )
  await page.route('**/api/members/b', (route) => route.fulfill({ status: 204 }))
  await page.goto('/')
  await page.getByRole('button', { name: '設定', exact: true }).click()
  await page.getByRole('button', { name: 'メンバー管理' }).click()
  const row = (email: string) => page.locator('#all-members .person').filter({ hasText: email })
  const remove = async (email: string) => {
    page.once('dialog', (dialog) => dialog.accept())
    await row(email).getByRole('button', { name: 'メンバーを削除' }).click()
  }
  let delayed: Promise<Response>
  try {
    await remove(first.email)
    await expect.poll(() => reads).toBe(2)
    await remove(second.email)
    await expect(row(first.email)).toContainText('更新後の名前')
    await expect(row(second.email)).toHaveCount(0)
    await expect(page.locator('#notice')).toHaveText('一人目の削除に失敗しました')

    delayed = page.waitForResponse('**/api/members')
  } finally {
    release()
  }
  expect(await (await delayed).finished()).toBeNull()
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())))
  await expect(row(first.email)).toContainText('更新後の名前')
  await expect(row(second.email)).toHaveCount(0)
})

test('Google ログインの準備不足、認証失敗、招待対象外を区別する', async ({ page }) => {
  let ready = false
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { user: null, demo: false, loginReady: ready } }),
  )
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'ログインの準備中です' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Google でログイン' })).toHaveCount(0)
  ready = true
  for (const [query, title] of [
    ['invite=1', 'オフィスに招待されました'],
    ['auth=failed', 'ログインを完了できませんでした'],
    ['auth=cancelled', 'ログインをキャンセルしました'],
    ['denied=1', 'オフィスに入れません'],
  ]) {
    await page.goto('/?' + query)
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Google でログイン' })).toBeVisible()
  }
})

test('別タブでアカウントが変わったら、古いタブの保存と再接続を拒否する', async ({ page }) => {
  await page.goto('/?ready')
  const enter = page.getByRole('button', { name: 'オフィスに入る' })
  await expect(enter).toBeVisible()
  const original = (await (await page.request.get('/api/session')).json()).user
  const origin = new URL(page.url()).origin
  const headers = { Origin: origin }
  const response = await page.request.post('/api/members', {
    headers,
    data: { email: crypto.randomUUID() + '@example.org' },
  })
  const { link } = await response.json()
  const second = await page.context().newPage()
  try {
    await second.goto('/api/login' + new URL(link, origin).search)
    await expect(second.getByText('アバターを作る', { exact: true })).toBeVisible()
    const next = (await (await page.request.get('/api/session')).json()).user
    expect(next.id).not.toBe(original.id)
    expect((await page.request.get('/api/ws?account=' + original.id, { headers })).status()).toBe(
      401,
    )
    await page.locator('select[name=presence]').selectOption('focus')
    await enter.click()
    await expect(page.getByText('ログインが必要です', { exact: true })).toBeVisible()
    expect((await (await page.request.get('/api/session')).json()).user).toEqual(next)
  } finally {
    await second.close()
  }
})

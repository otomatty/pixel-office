import { expect, test } from '@playwright/test'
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

// Run the actual deployment bundle, including the SQLite Durable Object.
// No network request goes to a real OAuth provider or a deployed office.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Miniflare, Response } from 'miniflare'
import { entryScript, verifyOffice } from '../scripts/verify.ts'

const root = '.cloudflare/output/v1/workers/default/'
const {
  name,
  compatibilityDate,
  assets,
  exports,
  env,
  manifest: { mainModule },
} = JSON.parse(readFileSync(root + 'worker.config.json', 'utf8'))
const contents = readFileSync(root + 'bundle/' + mainModule, 'utf8')
assert(!('LOCAL_DEMO' in env))
const origin = 'https://office.example.org'
const owner = 'owner@example.org'
const member = 'guest@example.org'
const settings = {
  GOOGLE_CLIENT_ID: 'mock',
  GOOGLE_CLIENT_SECRET: 'test-only',
  ADMIN_EMAIL: owner,
  ICE_SERVERS: '[{"urls":"stun:stun.example.org"}]',
}
for (const key of Object.keys(settings)) assert.equal(env[key].type, 'secret')

async function provider(request, worker) {
  if (request.url === 'https://oauth2.googleapis.com/token') {
    const form = new URLSearchParams(await request.text())
    const callback = form.get('redirect_uri')
    assert([origin, (await worker.ready).origin].some((url) => callback === url + '/api/callback'))
    assert.equal(form.get('client_secret'), settings.GOOGLE_CLIENT_SECRET)
    assert(form.get('code_verifier'))
    if (form.get('code') === 'failure') return new Response(null, { status: 503 })
    return Response.json({ access_token: form.get('code') })
  }
  assert.equal(request.url, 'https://openidconnect.googleapis.com/v1/userinfo')
  const email = request.headers.get('Authorization').slice(7)
  return Response.json({ email, sub: 'account-' + email, email_verified: true })
}

async function office(bindings, run) {
  const values = Object.entries({ ...bindings, LOCAL_DEMO: 'enabled' })
  const worker = new Miniflare({
    cf: false,
    workers: [
      {
        config: {
          name,
          compatibilityDate,
          assets: { ...assets, hasUserWorker: true, directory: root + 'assets' },
          exports,
          manifest: { mainModule, modules: { [mainModule]: { type: 'esm', contents } } },
          env: Object.fromEntries(values.map(([key, value]) => [key, { type: 'text', value }])),
        },
        dev: {
          unsafeRegisterWorker: false,
          outboundService: { type: 'fetcher', handler: provider },
        },
      },
    ],
  })
  try {
    const home = await worker.dispatchFetch(origin + '/?invite=1')
    assert.equal(home.status, 200)
    assert.match(home.headers.get('Content-Security-Policy') ?? '', /frame-ancestors 'none'/)
    assert.equal(home.headers.get('Referrer-Policy'), 'no-referrer')
    assert.match(home.headers.get('Permissions-Policy') ?? '', /camera=\(self\)/)
    const script = (await home.text()).match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
    assert(script)
    const bundle = await worker.dispatchFetch(origin + script)
    assert.equal(bundle.status, 200)
    assert.match(bundle.headers.get('Cache-Control') ?? '', /immutable/)
    await bundle.arrayBuffer()
    const session = await worker.dispatchFetch(origin + '/api/session')
    assert.equal(session.headers.get('Cache-Control'), 'no-store')
    await session.json()
    if (bindings === settings) {
      await verifyOffice(
        origin,
        JSON.parse(readFileSync('.cloudflare/output/v1/config.json', 'utf8')).buildContext.mode,
        process.env.GITHUB_SHA || 'local',
        entryScript(readFileSync(root + 'assets/index.html', 'utf8')),
        (url) => worker.dispatchFetch(url, { redirect: 'manual' }),
      )
    }
    if (bindings === settings && process.argv.includes('--browser')) {
      const { smoke } = await import('./production-browser.mjs')
      await smoke((await worker.ready).origin, owner)
    }
    await run((path, cookie = '', method = 'GET', body) =>
      worker.dispatchFetch(origin + '/api/' + path, {
        redirect: 'manual',
        method,
        headers: { cookie, origin, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      }),
    )
  } finally {
    await worker.dispose()
  }
}

async function login(api, code, expected = '/') {
  const start = await api('login')
  const url = new URL(start.headers.get('Location'))
  assert.equal(url.origin, 'https://accounts.google.com')
  const state = url.searchParams.get('state')
  const cookie = start.headers.get('Set-Cookie').split(';')[0]
  const query = new URLSearchParams({
    state,
    ...(code === 'cancel' ? { error: 'access_denied' } : { code }),
  })
  const response = await api('callback?' + query, cookie)
  assert.equal(response.status, 302)
  assert.equal(response.headers.get('Location'), expected)
  const cookies = response.headers.getSetCookie()
  assert(cookies.some((c) => c.startsWith('__Host-oauth=;') && c.includes('Max-Age=0')))
  const session = cookies.find((c) => c.startsWith('__Host-pixel='))
  if (expected !== '/') return assert.equal(session, undefined)
  for (const rule of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/'])
    assert(session.includes(rule))
  return session.split(';')[0]
}

await office({}, async (api) => {
  assert.deepEqual(await (await api('session')).json(), {
    user: null,
    demo: false,
    loginReady: false,
  })
  assert.equal((await api('login')).headers.get('Location'), '/?auth=setup')
  assert.equal((await api('members')).status, 401)
})
await office(settings, async (api) => {
  const session = async (cookie) => (await api('session', cookie)).json()
  assert.deepEqual(await session(), { user: null, demo: false, loginReady: true })
  await login(api, 'cancel', '/?auth=cancelled')
  await login(api, 'failure', '/?auth=failed')
  await login(api, member, '/?denied=1')
  const admin = await login(api, owner)
  assert((await session(admin)).user.admin)
  assert.deepEqual((await session(admin)).iceServers, [{ urls: ['stun:stun.example.org'] }])
  const invite = await api('members', admin, 'POST', { email: member })
  assert.equal(invite.status, 201)
  const { link, member: invited } = await invite.json()
  assert.equal(link, '/?invite=1')
  const list = async () => (await api('members', admin)).json()
  assert.equal((await list()).find((m) => m.invited).link, link)
  const guest = await login(api, member)
  const { user } = await session(guest)
  assert.equal(user.id, invited.id)
  assert.equal(user.admin, false)
  assert.equal(user.first, true)
  assert((await list()).every((m) => !m.invited && !m.link))
  assert.equal((await api('members', guest)).status, 403)
  assert.equal((await api('profile', guest, 'PATCH', { avatar: user.avatar })).status, 200)
  assert.equal((await session(guest)).user.first, false)
  assert.equal((await api('members/' + user.id, admin, 'DELETE')).status, 200)
  assert.equal((await session(guest)).user, null)
  await login(api, member, '/?denied=1')
  assert.equal((await api('logout', admin, 'POST')).status, 200)
  assert.equal((await session(admin)).user, null)
})
for (const ICE_SERVERS of ['invalid', '[{"urls":"stun:example.org:abc"}]']) {
  await office({ ...settings, ICE_SERVERS }, async (api) => {
    const session = await (await api('session', await login(api, owner))).json()
    assert(session.user.admin && session.iceInvalid && !session.iceServers)
  })
}
console.log(
  'Production Worker verified: demo disabled, OAuth, invitations, revocation, logout and ICE fallback.',
)

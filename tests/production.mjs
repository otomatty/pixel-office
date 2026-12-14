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
const staging = name === 'pixel-office-staging'
const turn = { TURN_KEY_ID: 'a'.repeat(32), TURN_KEY_API_TOKEN: 'b'.repeat(64) }
const relay = {
  urls: [
    'turn:turn.cloudflare.com:3478?transport=udp',
    'turns:turn.cloudflare.com:443?transport=tcp',
  ],
  username: 'test-user',
  credential: 'test-credential',
}
let issued = 0
let onIssue
const settings = {
  GOOGLE_CLIENT_ID: 'mock',
  GOOGLE_CLIENT_SECRET: 'test-only',
  ADMIN_EMAIL: owner,
  ICE_SERVERS: '[{"urls":"stun:stun.example.org"}]',
  ...(staging ? turn : {}),
}
for (const key of Object.keys(settings)) assert.equal(env[key].type, 'secret')
assert.equal('TURN_KEY_ID' in env, staging)
assert.equal('TURN_KEY_API_TOKEN' in env, staging)

async function provider(request, worker) {
  if (
    request.url ===
    'https://rtc.live.cloudflare.com/v1/turn/keys/' +
      turn.TURN_KEY_ID +
      '/credentials/generate-ice-servers'
  ) {
    assert.equal(request.method, 'POST')
    assert.equal(request.headers.get('Authorization'), 'Bearer ' + turn.TURN_KEY_API_TOKEN)
    assert.deepEqual(await request.json(), { ttl: 3600 })
    issued++
    const override = await onIssue?.()
    if (override) return override
    return Response.json(
      { iceServers: [{ ...relay, private: turn.TURN_KEY_API_TOKEN }] },
      { status: 201 },
    )
  }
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
      await smoke((await worker.ready).origin, owner, staging)
    }
    await run((path, cookie = '', method = 'GET', body, headers) =>
      worker.dispatchFetch(origin + '/api/' + path, {
        redirect: 'manual',
        method,
        headers: { cookie, origin, 'content-type': 'application/json', ...headers },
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
  const adminId = (await session(admin)).user.id
  const relayRequest = (token, id, headers) =>
    api(
      'turn',
      token,
      'POST',
      { ttl: 999999 },
      {
        'X-Pixel-Account': id,
        ...headers,
      },
    )
  const start = issued
  assert.equal((await api('turn', '', 'POST')).status, 401)
  assert.equal(
    (await relayRequest(guest, user.id, { origin: 'https://foreign.example' })).status,
    403,
  )
  assert.equal((await relayRequest(guest, adminId)).status, 401)
  assert.equal((await relayRequest(guest, user.id)).status, staging ? 403 : 404)
  assert.equal(issued, start)
  const remove = async () => {
    assert.equal((await api('members/' + user.id, admin, 'DELETE')).status, 200)
  }
  if (staging) {
    const join = async (token, id) => {
      const response = await api('ws?account=' + id, token, 'GET', undefined, {
        upgrade: 'websocket',
      })
      assert.equal(response.status, 101)
      response.webSocket.accept()
      return response.webSocket
    }
    const adminSocket = await join(admin, adminId)
    const guestSocket = await join(guest, user.id)
    const otherSession = await login(api, owner)
    assert.equal((await relayRequest(otherSession, adminId)).status, 403)
    assert.equal((await session(guest)).turnEnabled, true)
    assert(!JSON.stringify(await session(guest)).includes(turn.TURN_KEY_API_TOKEN))
    assert.equal((await api('turn', admin, 'POST')).status, 403)
    assert.equal((await api('turn', admin)).status, 404)
    for (let i = 0; i < 2; i++) {
      const response = await relayRequest(admin, adminId)
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('Cache-Control'), 'no-store')
      const body = await response.json()
      assert.deepEqual(body.iceServers, [relay])
      assert(body.expiresIn > 3000 && body.expiresIn <= 3600)
      assert.deepEqual(Object.keys(body).sort(), ['expiresIn', 'iceServers'])
    }
    assert.equal(issued, start + 1)
    // Pause the provider and remove the member while the office awaits the response.
    const entered = Promise.withResolvers()
    const resume = Promise.withResolvers()
    onIssue = () => {
      entered.resolve()
      return resume.promise
    }
    const pending = relayRequest(guest, user.id)
    await Promise.race([
      entered.promise,
      pending.then(() => assert.fail('Expected a pending TURN request')),
    ])
    await remove()
    resume.resolve()
    onIssue = undefined
    assert.equal((await pending).status, 401)
    assert.equal((await relayRequest(guest, user.id)).status, 401)
    assert.equal(issued, start + 2)
    guestSocket.close()
    adminSocket.close()
    // A replacement session can only obtain credentials after it joins.
    assert.equal((await api('logout', admin, 'POST')).status, 200)
    const nextSocket = await join(otherSession, adminId)
    onIssue = () => new Response(turn.TURN_KEY_API_TOKEN, { status: 403 })
    for (let i = 0; i < 2; i++) {
      const unavailable = await relayRequest(otherSession, adminId)
      assert.equal(unavailable.status, 503)
      assert.equal(unavailable.headers.get('Cache-Control'), 'no-store')
      assert(!(await unavailable.text()).includes(turn.TURN_KEY_API_TOKEN))
    }
    assert.equal(issued, start + 3)
    assert.equal((await session(otherSession)).user.id, adminId)
    onIssue = undefined
    nextSocket.close()
    await api('logout', otherSession, 'POST')
  } else {
    assert.equal((await session(guest)).turnEnabled, undefined)
    await remove()
  }
  assert.equal((await session(guest)).user, null)
  await login(api, member, '/?denied=1')
  assert.equal((await api('logout', admin, 'POST')).status, 200)
  assert.equal((await relayRequest(admin, adminId)).status, 401)
  assert.equal((await session(admin)).user, null)
})
for (const ICE_SERVERS of ['invalid', '[{"urls":"stun:example.org:abc"}]']) {
  await office({ ...settings, ICE_SERVERS }, async (api) => {
    const session = await (await api('session', await login(api, owner))).json()
    assert(session.user.admin && session.iceInvalid && !session.iceServers)
  })
}
console.log(name, 'verified: OAuth, membership, logout, ICE fallback and TURN access policy.')

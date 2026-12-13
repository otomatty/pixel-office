import { createHash } from 'node:crypto'
import { expect, spyOn, test } from 'bun:test'
import { cookie, googleIdentity, redirect, startGoogle } from '../server/google'

const member = { email: 'guest@example.org', name: 'メンバー', sub: 'google-2' }

function fakeProvider(responses: Response[] = []) {
  const send = async (_input: RequestInfo | URL) => {
    const response = responses.shift()
    if (!response) throw Error('Unexpected request')
    return response
  }
  return send as typeof fetch
}

test('Google OAuth requires matching browser state and S256 PKCE', async () => {
  const credentials = { GOOGLE_CLIENT_ID: 'example', GOOGLE_CLIENT_SECRET: 'unused' }
  const origin = 'https://office.example.org'
  // This verifier produces both '+' and '/' in standard base64.
  const uuid = spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000008')
  const response = await startGoogle(origin, credentials).finally(() => uuid.mockRestore())
  expect(response.status).toBe(302)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
  expect(redirect(origin).headers.has('Set-Cookie')).toBe(false)
  const location = new URL(response.headers.get('Location')!)
  expect(location.origin + location.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
  const params = location.searchParams
  expect(params.get('client_id')).toBe(credentials.GOOGLE_CLIENT_ID)
  expect(params.get('scope')).toBe('openid email profile')
  expect(params.get('response_type')).toBe('code')
  expect(params.get('prompt')).toBe('select_account')
  expect(params.get('redirect_uri')).toBe(origin + '/api/callback')
  expect(params.get('code_challenge_method')).toBe('S256')
  const oauth = response.headers.get('Set-Cookie')!
  expect(oauth).toContain('HttpOnly; Secure; SameSite=Lax')
  expect(oauth).toContain(params.get('state')!)
  const verifier = oauth.split(';')[0].split('.')[1]
  expect(verifier).toMatch(/^[A-Za-z0-9._~-]{43,128}$/)
  expect(params.get('code_challenge')).toBe(
    createHash('sha256').update(verifier).digest('base64url'),
  )
  const callback = new Request(origin + '/api/callback?state=invalid&code=example', {
    headers: { Cookie: oauth },
  })
  expect(await googleIdentity(callback, credentials, fakeProvider())).toBeUndefined()
})

test('Google OAuth exchanges a bound code and accepts only verified userinfo', async () => {
  const credentials = { GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'mock' }
  const callback = (state: string) =>
    new Request('https://office.example.org/api/callback?code=auth-code&state=' + state, {
      headers: { Cookie: '__Host-oauth=nonce.verifier' },
    })
  const calls: string[] = []
  let verified = false
  const provider = async (input: RequestInfo | URL, options?: RequestInit) => {
    calls.push(String(input))
    if (String(input) === 'https://oauth2.googleapis.com/token') {
      expect(options?.method).toBe('POST')
      expect(Object.fromEntries(options?.body as URLSearchParams)).toEqual({
        client_id: 'test',
        client_secret: 'mock',
        code: 'auth-code',
        code_verifier: 'verifier',
        grant_type: 'authorization_code',
        redirect_uri: 'https://office.example.org/api/callback',
      })
      return Response.json({ access_token: 'mock-access-token' })
    }
    expect(String(input)).toBe('https://openidconnect.googleapis.com/v1/userinfo')
    expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer mock-access-token')
    return Response.json({ ...member, email: member.email.toUpperCase(), email_verified: verified })
  }
  const fakeFetch = provider as typeof fetch
  expect(await googleIdentity(callback('mismatch'), credentials, fakeFetch)).toBeUndefined()
  expect(calls).toHaveLength(0)
  expect(await googleIdentity(callback('nonce'), credentials, fakeFetch)).toBeUndefined()
  verified = true
  expect(await googleIdentity(callback('nonce'), credentials, fakeFetch)).toEqual(member)
  expect(calls).toHaveLength(4)
})

test('OAuth は同じ接頭辞の Cookie と不完全な認証情報を受け付けない', async () => {
  const url = 'https://office.example.org/api/callback?state=state&code=code'
  const key = '__Host-oauth'
  const request = (value: string) => new Request(url, { headers: { Cookie: value } })
  expect(cookie(new Request(url), key)).toBe('')
  expect(cookie(request('other=1'), key)).toBe('')
  expect(cookie(request(key + '2=bad; ' + key + '=state.secret'), key)).toBe('state.secret')
  const credentials = { GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'unused' }
  for (const value of ['state', 'state.', '.secret']) {
    const callback = request(key + '=' + value)
    expect(await googleIdentity(callback, credentials, fakeProvider())).toBeUndefined()
  }
})

test('Google のエラーや未検証の属性を拒否し、表示名とアドレスを正規化する', async () => {
  const credentials = { GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'unused' }
  const callback = new Request('https://office.example.org/api/callback?state=state&code=code', {
    headers: { Cookie: '__Host-oauth=state.secret' },
  })
  const token = { access_token: 'mock' }
  const user = { ...member, email_verified: true }
  function identity(responses: Response[]) {
    return googleIdentity(callback, credentials, fakeProvider(responses))
  }
  expect(await identity([Response.json(token, { status: 403 })])).toBeUndefined()
  expect(await identity([Response.json({})])).toBeUndefined()
  expect(
    await identity([Response.json(token), Response.json(user, { status: 500 })]),
  ).toBeUndefined()
  for (const invalid of [{ email: '' }, { sub: '' }, { email_verified: 'true' }]) {
    expect(
      await identity([Response.json(token), Response.json({ ...user, ...invalid })]),
    ).toBeUndefined()
  }
  const padded = { ...user, email: ' GUEST@example.org ', name: '  ' + 'あ'.repeat(25) }
  expect(await identity([Response.json(token), Response.json(padded)])).toEqual({
    ...member,
    name: 'あ'.repeat(24),
  })
  expect(await identity([Response.json(token), Response.json({ ...user, name: '' })])).toEqual({
    ...member,
    name: 'guest',
  })
})

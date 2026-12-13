export type Credentials = { GOOGLE_CLIENT_ID: string; GOOGLE_CLIENT_SECRET: string }

export function cookie(req: Request, key: string) {
  const pair = req.headers
    .get('Cookie')
    ?.split(';')
    .find((value) => value.trim().startsWith(key + '='))
  return pair?.split('=')[1] ?? ''
}

export function redirect(location: string, setCookie?: string) {
  const headers = new Headers({
    Location: location,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  })
  if (setCookie) headers.append('Set-Cookie', setCookie)
  return new Response(null, { status: 302, headers })
}

// The PKCE verifier and state are tied to this browser, and the provider can use a code once.
export async function startGoogle(origin: string, env: Credentials) {
  const state = crypto.randomUUID()
  const verifier = crypto.randomUUID() + crypto.randomUUID()
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const challenge = btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
  const params = new URLSearchParams({
    state,
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: origin + '/api/callback',
    response_type: 'code',
    scope: 'openid email profile',
    prompt: 'select_account',
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })
  return redirect(
    'https://accounts.google.com/o/oauth2/v2/auth?' + params,
    `__Host-oauth=${state}.${verifier}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`,
  )
}

export async function googleIdentity(req: Request, env: Credentials, providerFetch = fetch) {
  const { origin, searchParams } = new URL(req.url)
  const code = searchParams.get('code')
  const [state, verifier] = cookie(req, '__Host-oauth').split('.')
  if (!state || !verifier || state !== searchParams.get('state') || !code) return

  const signal = AbortSignal.timeout(12000)
  const exchange = await providerFetch('https://oauth2.googleapis.com/token', {
    signal,
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: origin + '/api/callback',
    }),
  })
  if (!exchange.ok) return
  const { access_token } = await exchange.json<{ access_token: string }>()
  if (!access_token) return

  const result = await providerFetch('https://openidconnect.googleapis.com/v1/userinfo', {
    signal,
    headers: { Authorization: 'Bearer ' + access_token },
  })
  if (!result.ok) return
  const user = await result.json<{
    sub: string
    email: string
    email_verified: boolean
    name?: string
  }>()
  if (user.email_verified !== true || !user.email || !user.sub) return
  return {
    sub: user.sub,
    email: user.email.trim().toLowerCase(),
    name: (user.name || user.email.split('@')[0]).trim().slice(0, 24),
  }
}

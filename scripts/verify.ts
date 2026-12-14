// Read only public endpoints. Never follow the OAuth redirect or log cookies,
// query strings, response bodies, or the provider's client ID.
export function entryScript(html: string) {
  const path = html.match(/src="(\/assets\/[\w.-]+\.js)"/)?.[1]
  if (!path) throw Error('Missing application entry point')
  return path
}

export async function verifyOffice(
  origin: string,
  target: string,
  revision: string,
  entry: string,
  get: (url: string) => Promise<Response> = (url) =>
    fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10000) }),
) {
  const session = await get(origin + '/api/session')
  if (
    session.status !== 200 ||
    session.headers.get('X-Office-Environment') !== target ||
    session.headers.get('X-Office-Revision') !== revision ||
    !session.headers.get('Cache-Control')?.includes('no-store')
  )
    throw Error('Worker revision or session headers do not match')
  const state = (await session.json()) as Record<string, unknown>
  if (
    state.demo !== false ||
    state.user !== null ||
    state.loginReady !== true ||
    'iceServers' in state ||
    'turnEnabled' in state ||
    session.headers.has('Set-Cookie')
  )
    throw Error('Expected anonymous, login-ready production session')

  const home = await get(origin + '/')
  if (home.status !== 200 || entryScript(await home.text()) !== entry)
    throw Error('Unexpected home page')
  const script = await get(origin + entry)
  if (script.status !== 200 || !script.headers.get('Content-Type')?.includes('javascript'))
    throw Error('Application bundle unavailable')
  await script.arrayBuffer()

  const login = await get(origin + '/api/login')
  const location = new URL(login.headers.get('Location') ?? '/', origin)
  if (
    login.status !== 302 ||
    location.origin !== 'https://accounts.google.com' ||
    location.searchParams.get('redirect_uri') !== origin + '/api/callback'
  )
    throw Error('Google login redirect is not ready')
}

import type { TurnLease } from '../src/types'
import { validateIce, type Env } from './config'

const ttl = 3600
const refreshBefore = 600
const retrySeconds = 30

export function turnKey(env: Partial<Env>) {
  const { TURN_KEY_ID: id, TURN_KEY_API_TOKEN: token } = env
  if (
    typeof id === 'string' &&
    /^[a-f0-9]{32}$/i.test(id) &&
    typeof token === 'string' &&
    /^[a-zA-Z0-9._~-]{32,256}$/.test(token)
  )
    return { id, token }
}

type Key = NonNullable<ReturnType<typeof turnKey>>
type Provider = (url: string, init: RequestInit) => Promise<Response>
type Grant = { iceServers: RTCIceServer[]; expiresAt: number }
type Entry = { retryAt: number; grant?: Grant }

// Keep the provider URL, lifetime and authorization entirely server-controlled.
async function generate(key: Key, request: Provider) {
  const response = await request(
    'https://rtc.live.cloudflare.com/v1/turn/keys/' + key.id + '/credentials/generate-ice-servers',
    {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    },
  )
  if (!response.ok) return
  const body = (await response.json()) as { iceServers?: unknown } | null
  const servers = validateIce(body?.iceServers, key.token)
  if (!servers?.some((server) => server.credential)) return
  // Never hand out provider metadata, a reflected key, or unrelated destinations.
  for (const server of servers) {
    for (const url of [server.urls].flat()) {
      if (!/^(stun:stun|turns?:turn)\.cloudflare\.com:\d+(\?transport=(udp|tcp))?$/.test(url))
        return
    }
  }
  return servers
}

// Only the office object owns this cache. Losing it on hibernation is safe.
// Do not put credentials in SQLite, WebSocket attachments, logs or the roster.
export class TurnIssuer {
  private members = new Map<string, Entry>()

  forget(id: string) {
    this.members.delete(id)
  }

  async issue(id: string, key: Key, request: Provider = fetch): Promise<TurnLease | undefined> {
    const now = Date.now()
    for (const [member, entry] of this.members) {
      if (entry.retryAt <= now && (!entry.grant || entry.grant.expiresAt <= now))
        this.members.delete(member)
    }
    const previous = this.members.get(id)
    if (previous?.grant) {
      const { iceServers, expiresAt } = previous.grant
      const expiresIn = Math.floor((expiresAt - now) / 1000)
      if (expiresIn > refreshBefore) return { iceServers, expiresIn }
    }
    if (previous && now < previous.retryAt) return
    // Reserve before yielding so concurrent requests cannot fan out to Cloudflare.
    const entry: Entry = { retryAt: now + retrySeconds * 1000 }
    this.members.set(id, entry)
    const iceServers = await generate(key, request).catch(() => undefined)
    const expiresAt = now + ttl * 1000
    const expiresIn = Math.floor((expiresAt - Date.now()) / 1000)
    if (!iceServers || expiresIn <= refreshBefore || this.members.get(id) !== entry) return
    entry.grant = { iceServers, expiresAt }
    return { iceServers, expiresIn }
  }
}

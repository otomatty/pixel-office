import type { Credentials } from './google'

export type Env = Credentials & { LOCAL_DEMO?: string; ADMIN_EMAIL: string; ICE_SERVERS?: string }

export function validEmail(email: string) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

export function loginConfigured(env: Partial<Env>) {
  return !!(
    env.GOOGLE_CLIENT_ID?.trim() &&
    env.GOOGLE_CLIENT_SECRET?.trim() &&
    env.ADMIN_EMAIL &&
    validEmail(env.ADMIN_EMAIL.trim())
  )
}

function validIceUrl(value: unknown) {
  if (typeof value !== 'string') return false
  const match =
    /^(stuns?|turns?):(\[[\da-f:.]+\]|[a-z\d.-]+)(?::(\d{1,5}))?(\?transport=(?:udp|tcp))?$/i.exec(
      value,
    )
  if (!match) return false
  const [, scheme, host, port, transport] = match
  if (transport && !/^turn/i.test(scheme)) return false
  if (port && (Number(port) < 1 || Number(port) > 65535)) return false

  // ICE URIs have no // authority. Parse the isolated host with the URL
  // parser to validate IPv6 literals and IPv4 ranges, then check DNS labels.
  if (!URL.canParse('https://' + host)) return false
  if (host.startsWith('[')) return true
  const name = host.replace(/\.$/, '')
  return (
    name.length <= 253 &&
    name.split('.').every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))
  )
}

// Only pass browser ICE fields to signed-in members. A broken relay setting
// must not prevent login, chat, or an administrator from diagnosing it.
export function parseIce(value?: string): RTCIceServer[] | undefined {
  if (!value) return []
  try {
    const servers: unknown = JSON.parse(value)
    if (!Array.isArray(servers)) return
    const result: RTCIceServer[] = []
    for (const server of servers) {
      const urls = Array.isArray(server.urls) ? server.urls : [server.urls]
      if (!urls.length || !urls.every(validIceUrl)) return
      if (urls.some((url: string) => /^turns?:/i.test(url))) {
        const { username, credential } = server
        if (
          typeof username !== 'string' ||
          !username ||
          typeof credential !== 'string' ||
          !credential
        )
          return
        result.push({ urls, username, credential })
      } else result.push({ urls })
    }
    return result
  } catch {
    return
  }
}

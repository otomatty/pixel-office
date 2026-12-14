import type { Credentials } from './google'

export type Env = Credentials & {
  LOCAL_DEMO?: string
  ADMIN_EMAIL: string
  ICE_SERVERS?: string
  TURN_KEY_ID?: string
  TURN_KEY_API_TOKEN?: string
}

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

function iceScheme(value: unknown) {
  if (typeof value !== 'string') return
  const match =
    /^(stun|turn)s?:(\[[\da-f:.]+\]|[a-z\d.-]+)(?::(\d{1,5}))?(\?transport=(?:udp|tcp))?$/i.exec(
      value,
    )
  if (!match) return
  const [, protocol, host, port, transport] = match
  const scheme = protocol.toLowerCase()
  if (transport && scheme !== 'turn') return
  if (port && (Number(port) < 1 || Number(port) > 65535)) return

  // ICE URIs have no // authority. Parse the isolated host with the URL
  // parser to validate IPv6 literals and IPv4 ranges, then check DNS labels.
  if (!URL.canParse('https://' + host)) return
  if (host.startsWith('[')) return scheme
  const name = host.replace(/\.$/, '')
  if (
    name.length <= 253 &&
    name.split('.').every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))
  )
    return scheme
}

// Only pass browser ICE fields to signed-in members. A broken relay setting
// must not prevent login, chat, or an administrator from diagnosing it.
export function parseIce(value?: string, privateToken?: string) {
  if (!value) return []
  try {
    return validateIce(JSON.parse(value), privateToken)
  } catch {
    return
  }
}

export function validateIce(servers: unknown, privateToken?: string): RTCIceServer[] | undefined {
  if (!Array.isArray(servers)) return
  const result: RTCIceServer[] = []
  for (const server of servers) {
    const urls = Array.isArray(server?.urls) ? server.urls : [server?.urls]
    const schemes = urls.map(iceScheme)
    if (!urls.length || schemes.includes(undefined)) return
    if (schemes.includes('turn')) {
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
  // Reject a provider key accidentally copied to the public ICE settings.
  if (privateToken && JSON.stringify(result).includes(privateToken)) return
  return result
}

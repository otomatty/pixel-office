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
      if (
        !urls.length ||
        !urls.every(
          (url: unknown) =>
            typeof url === 'string' &&
            /^(stun|stuns|turn|turns):[^\s/?#@]+(\?transport=(udp|tcp))?$/i.test(url),
        )
      )
        return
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

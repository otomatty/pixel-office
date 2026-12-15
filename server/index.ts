import { cameraYaw } from '../src/camera'
import { DurableObject } from 'cloudflare:workers'
import type { Profile, Session } from '../src/types'
import { cookie, googleIdentity, redirect, startGoogle } from './google'
import { Room } from './room'
import { turnKey, TurnIssuer } from './turn'
import { day, sessionLifetime } from './store'
import { readProfileBody, validAvatar, validSettings } from './validation'

import { loginConfigured, parseIce, validEmail, type Env } from './config'

const noStore = { 'Cache-Control': 'no-store' }
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: noStore })
const error = (status: number, message: string) => json({ error: message }, status)

// DEV is compiled away in builds. Development and production must never share account data.
function localDemo(env: Env) {
  return import.meta.env.DEV && env.LOCAL_DEMO === 'enabled'
}

export default {
  fetch(req, env, ctx) {
    const { origin, pathname } = new URL(req.url)
    if (!pathname.startsWith('/api/')) return error(404, 'ページが見つかりません。')
    if ((req.method !== 'GET' || pathname === '/api/ws') && req.headers.get('Origin') !== origin) {
      return error(403, 'このオリジンからは操作できません。')
    }
    const { Office } = ctx.exports as { Office: DurableObjectNamespace }
    return Office.getByName(localDemo(env) ? 'demo' : 'main').fetch(req)
  },
} satisfies ExportedHandler<Env>

export class Office extends DurableObject<Env> {
  private room = new Room(this.ctx)
  private store = this.room.store
  private demo = localDemo(this.env)
  private relay = new TurnIssuer()
  private relayKey = this.demo ? undefined : turnKey(this.env)
  private cookieKey = this.demo ? 'pixel-demo' : '__Host-pixel'

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // An idle office can stay hibernated. Only this exact heartbeat bypasses
    // application code. Alarms and normal messages still enforce expiration.
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'),
    )
  }

  private session(user?: Profile) {
    const data: Session = {
      user: user ?? null,
      demo: this.demo,
      loginReady: this.demo || loginConfigured(this.env),
    }
    if (user) {
      if (this.relayKey) data.turnEnabled = true
      const ice = parseIce(this.env.ICE_SERVERS, this.env.TURN_KEY_API_TOKEN)
      if (!ice) data.iceInvalid = true
      else if (ice.length) data.iceServers = ice
    }
    const response = json(data)
    response.headers.set('X-Office-Environment', import.meta.env.MODE)
    response.headers.set('X-Office-Revision', __OFFICE_REVISION__)
    return response
  }

  private endSession(token: string) {
    if (!token) return
    const id = this.store.logout(token)
    if (id) this.relay.forget(id)
    for (const peer of this.room.peers.values()) {
      if (peer.token === token) this.room.revoke(peer.player.id)
    }
  }

  private login(user: Profile, response: Response, previous = '') {
    this.endSession(previous)
    const lifetime = this.demo ? day : sessionLifetime
    const token = this.store.login(user.id, lifetime)
    const secure = this.demo ? '' : '; Secure'
    response.headers.append(
      'Set-Cookie',
      `${this.cookieKey}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${lifetime / 1000}${secure}`,
    )
    if (this.demo) {
      response.headers.append(
        'Set-Cookie',
        `pixel-account=${user.id}; Path=/; HttpOnly; SameSite=Lax`,
      )
    }
    this.ctx.waitUntil(this.ensureAlarm())
    return response
  }

  private async ensureAlarm() {
    const scheduled = await this.ctx.storage.getAlarm()
    const due = this.room.nextExpiry(Date.now() + day)
    if (scheduled === null || due < scheduled) await this.ctx.storage.setAlarm(due)
  }

  async alarm() {
    this.store.cleanup(this.demo)
    this.room.revokeExpired()
    if (
      this.ctx.storage.sql
        .exec('SELECT 1 FROM chat UNION ALL SELECT 1 FROM sessions LIMIT 1')
        .toArray().length
    ) {
      await this.ctx.storage.setAlarm(this.room.nextExpiry(Date.now() + day))
    }
  }

  private inviteLink(id: string) {
    return '/?invite=' + (this.demo ? id : '1')
  }

  private async authenticate(req: Request, url: URL) {
    if (this.demo) {
      const user = this.store.demo(cookie(req, 'pixel-account'), url.searchParams.get('invite'))
      return user
        ? this.login(user, redirect('/'), cookie(req, this.cookieKey))
        : redirect('/?denied=1')
    }
    if (!loginConfigured(this.env)) return redirect('/?auth=setup')
    if (url.pathname === '/api/login') return startGoogle(url.origin, this.env)
    const identity = await googleIdentity(req, this.env).catch(() => undefined)
    const user = identity && this.store.google(identity, this.env.ADMIN_EMAIL)
    const cancelled = url.searchParams.get('error') === 'access_denied'
    const failure = identity ? '/?denied=1' : cancelled ? '/?auth=cancelled' : '/?auth=failed'
    const response = redirect(
      user ? '/' : failure,
      '__Host-oauth=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0',
    )
    return user ? this.login(user, response, cookie(req, this.cookieKey)) : response
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const path = url.pathname
    const method = req.method
    if (method === 'GET' && (path === '/api/login' || path === '/api/callback')) {
      return this.authenticate(req, url)
    }

    // Read the request before looking up the session. Subsequent authorization and SQL
    // updates run together, so a concurrent removal cannot race the write.
    let input: Partial<Profile> = {}
    if (method === 'PATCH' || (method === 'POST' && path === '/api/members')) {
      try {
        const body = await readProfileBody(req)
        if (body === null) return error(413, 'データが大きすぎます。')
        input = JSON.parse(body)
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error()
      } catch {
        return error(400, '送信内容を確認してください。')
      }
    }

    this.room.revokeExpired()
    const token = cookie(req, this.cookieKey)
    const session = this.store.session(token)
    const user = session?.user
    if (user) Object.assign(user, this.room.peers.get(user.id)?.player)
    if (path === '/api/session' && method === 'GET') {
      if (this.demo && !token && !cookie(req, 'pixel-account')) {
        const created = this.store.demo('')!
        return this.login(created, this.session(created))
      }
      return this.session(user)
    }
    // Tabs share cookies. Never apply an old tab's actions to a newly signed-in
    // account. The expected public member ID is a consistency check only.
    const expected =
      path === '/api/ws' ? url.searchParams.get('account') : req.headers.get('X-Pixel-Account')
    if (expected && expected !== user?.id)
      return error(401, 'アカウントを確認して再入室してください。')
    if (path === '/api/logout' && method === 'POST') {
      this.endSession(token)
      const response = json({ ok: true })
      response.headers.append(
        'Set-Cookie',
        `${this.cookieKey}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${this.demo ? '' : '; Secure'}`,
      )
      return response
    }
    if (!session || !user) return error(401, 'ログインしてください。')

    if (path === '/api/turn' && method === 'POST') {
      if (!this.relayKey) return error(404, 'TURN は設定されていません。')
      const peer = this.room.peers.get(user.id)
      if (!expected || !peer || peer.token !== token)
        return error(403, '入室してから通話を開始してください。')
      const lease = await this.relay.issue(user.id, this.relayKey)
      // A logout, removal or replacement socket may have arrived during the fetch.
      if (!this.store.session(token)) return error(401, 'ログインしてください。')
      if (this.room.peers.get(user.id) !== peer) return error(403, '入室状態を確認してください。')
      if (!lease) return error(503, '通話の中継サーバーを利用できません。')
      return json(lease)
    }
    if (path === '/api/ws' && method === 'GET') {
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
        return error(426, 'WebSocket 接続が必要です。')
      const connection = this.room.connect(user, token, session.expires)
      this.ctx.waitUntil(this.ensureAlarm())
      return connection
    }
    if (path === '/api/profile' && method === 'PATCH') {
      if (input.settings !== undefined) {
        if (!validSettings(input.settings)) return error(400, '設定値を確認してください。')
        user.settings = { ...input.settings, yaw: cameraYaw(input.settings.yaw) }
      }
      if (input.name !== undefined) {
        if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 24) {
          return error(400, '表示名は1〜24文字にしてください。')
        }
        user.name = input.name.trim()
      }
      if (input.avatar !== undefined) {
        if (!validAvatar(input.avatar)) return error(400, 'アバターを確認してください。')
        user.avatar = input.avatar
        user.first = false
      }
      this.store.save(user)
      if (input.name || input.avatar) this.room.updateProfile(user)
      return json(user)
    }

    if (!user.admin) return error(403, '管理者のみ操作できます。')
    if (path === '/api/members' && method === 'GET') {
      return json(
        this.store
          .members()
          .map((member) =>
            member.invited ? { ...member, link: this.inviteLink(member.id) } : member,
          ),
      )
    }
    if (path === '/api/members' && method === 'POST') {
      const email = typeof input.email === 'string' && input.email.trim().toLowerCase()
      if (!email || !validEmail(email)) {
        return error(400, 'メールアドレスを確認してください。')
      }
      const member = this.store.invite(email)
      if (!member) return error(409, 'このメールアドレスは登録済みです。')
      return json({ member, link: this.inviteLink(member.id) }, 201)
    }
    if (path.startsWith('/api/members/') && method === 'DELETE') {
      const id = path.slice('/api/members/'.length)
      if (!this.store.remove(id)) return error(404, '削除できるメンバーが見つかりません。')
      this.relay.forget(id)
      this.room.revoke(id)
      return json({ ok: true })
    }
    return error(404, 'ページが見つかりません。')
  }

  webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer) {
    this.room.receive(socket, raw)
  }
  webSocketClose(socket: WebSocket) {
    this.room.close(socket)
    // Some hibernatable sockets still need a reply when the client leaves.
    // Runtimes that already completed the handshake report CLOSED.
    if (socket.readyState === WebSocket.CLOSING) socket.close(1000)
  }
  webSocketError(socket: WebSocket) {
    this.room.close(socket)
  }
}

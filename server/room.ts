import { seatById, seatedPosition, standingPosition } from '../src/seats'
import { placePlayer, reactions } from '../src/room-policy'
import type { Changes, ClientEvent, Player, Profile, ServerEvent } from '../src/types'
import { Store, publicPlayer } from './store'
import { sanitizePatch } from './validation'

type Attachment = {
  player: Player
  expires: number
  token: string
  saved: number
  knocked: number
}
type Connection = Attachment & { socket: WebSocket }
type Peer = Connection & { window: number; received: number; posts: number }

function send(socket: WebSocket, event: ServerEvent) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event))
}

function persist({ player, expires, token, saved, knocked, socket }: Connection) {
  socket.serializeAttachment({ player, expires, token, saved, knocked } satisfies Attachment)
}

export class Room {
  readonly peers = new Map<string, Peer>()
  private readonly closing = new Map<string, Connection>()
  readonly store: Store

  constructor(private ctx: DurableObjectState) {
    this.store = new Store(ctx.storage.sql)
    // Hibernation can reset the JS instance without closing the sockets.
    for (const socket of ctx.getWebSockets()) {
      const state: Attachment | null = socket.deserializeAttachment()
      if (!state) continue
      // The close callback can wake the room. Keep the final position out of
      // the live roster until the callback consumes it exactly once.
      if (socket.readyState !== WebSocket.OPEN) {
        this.closing.set(state.player.id, { ...state, socket })
        continue
      }
      this.peers.set(state.player.id, { ...state, socket, window: 0, received: 0, posts: 0 })
    }
  }

  nextExpiry(limit: number) {
    for (const peer of this.peers.values()) limit = Math.min(limit, peer.expires)
    return limit
  }

  revokeExpired(now = Date.now()) {
    for (const { player, expires } of this.peers.values()) {
      if (expires <= now) this.revoke(player.id)
    }
  }

  private broadcast(event: ServerEvent, skip?: WebSocket) {
    // Every recipient gets the same public payload. Encode it only once.
    const payload = JSON.stringify(event)
    for (const { socket } of this.peers.values()) {
      if (socket !== skip && socket.readyState === WebSocket.OPEN) socket.send(payload)
    }
  }

  connect(user: Profile, token: string, expires: number) {
    const { 0: client, 1: socket } = new WebSocketPair()
    const old = this.peers.get(user.id) ?? this.closing.get(user.id)
    if (old) {
      Object.assign(user, old.player)
      if (this.peers.has(user.id)) this.revoke(user.id, 4002)
      else this.close(old.socket)
    }
    this.ctx.acceptWebSocket(socket, [user.id])
    if (this.peers.size >= 50) {
      send(socket, { type: 'error', message: 'オフィスが満員です。' })
      send(socket, { type: 'disconnect', code: 4003 })
      socket.close(4003, 'full')
    } else {
      const player = publicPlayer(user)
      const position = placePlayer(
        standingPosition(player),
        [...this.peers.values()].map((p) => p.player),
      )
      Object.assign(player, position, {
        seat: null,
        audio: false,
        video: false,
        share: false,
        speaking: false,
      })
      const peer = {
        player,
        token,
        socket,
        expires,
        saved: Date.now(),
        knocked: 0,
        window: 0,
        received: 0,
        posts: 0,
      }
      this.peers.set(user.id, peer)
      persist(peer)
      const players = [...this.peers.values()].map((p) => p.player)
      send(socket, { type: 'init', players, messages: this.store.history() })
      this.broadcast({ type: 'join', player }, socket)
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  close(socket: WebSocket) {
    const [id] = this.ctx.getTags(socket)
    const peer = this.peers.get(id) ?? this.closing.get(id)
    if (!peer || peer.socket !== socket) return
    // A replaced socket can outlive its replacement in getWebSockets().
    // Invalidate its attachment so a later wake cannot replay this close.
    socket.serializeAttachment(null)
    this.peers.delete(id)
    this.closing.delete(id)
    this.store.checkpoint(peer.player)
    this.broadcast({ type: 'leave', id })
  }

  revoke(id: string, code = 4001) {
    const peer = this.peers.get(id)
    if (!peer) return
    this.close(peer.socket)
    send(peer.socket, { type: 'disconnect', code })
    peer.socket.close(code, code === 4001 ? 'revoked' : 'replaced')
  }

  updateProfile(user: Profile) {
    // A late close still checkpoints the avatar and can supply a reconnect's
    // player. Keep the final position, direction and presence from the socket.
    const pending = this.closing.get(user.id)
    if (pending) {
      Object.assign(pending.player, { name: user.name, avatar: user.avatar })
      persist(pending)
    }
    const peer = this.peers.get(user.id)
    if (!peer) return
    peer.player = publicPlayer(user)
    persist(peer)
    this.broadcast({ type: 'join', player: peer.player })
  }

  private shareAvailable(peer: Peer) {
    return ![...this.peers.values()].some((other) => peer !== other && other.player.share)
  }

  private update(peer: Peer, input: Changes) {
    const { player, socket } = peer
    const patch = sanitizePatch(player, input)
    if (!patch) return
    if (patch.share && !this.shareAvailable(peer)) {
      patch.share = false
      send(socket, { type: 'update', id: player.id, patch: { share: false } })
      send(socket, { type: 'error', message: '別のメンバーが画面を共有しています。' })
    }
    // Keep the two coordinates together, including when only one axis moved.
    // A seat release and enforced media stops are changes in their own right.
    const samePosition = patch.x === player.x && patch.z === player.z
    for (const key of Object.keys(patch) as (keyof Changes)[]) {
      const unchanged = key === 'x' || key === 'z' ? samePosition : player[key] === patch[key]
      if (unchanged) delete patch[key]
    }
    if (!Object.keys(patch).length) return
    Object.assign(player, patch)
    if (patch.presence || patch.avatar || Date.now() - peer.saved >= 10_000) {
      this.store.checkpoint(player)
      peer.saved = Date.now()
    }
    persist(peer)
    this.broadcast({ type: 'update', id: player.id, patch }, socket)
  }

  receive(socket: WebSocket, raw: string | ArrayBuffer) {
    const now = Date.now()
    // Timers can fire late after hibernation. Check recipients as well as the sender.
    this.revokeExpired(now)
    const [from] = this.ctx.getTags(socket)
    const peer = this.peers.get(from)
    if (!peer || peer.socket !== socket) return
    if (typeof raw !== 'string' || raw.length > 32768) return
    if (now - peer.window >= 1000) Object.assign(peer, { window: now, received: 0, posts: 0 })
    // A burst of ICE candidates can fill the window while presenting. Allow
    // only a small stop frame from the current presenter after that point.
    const limited = ++peer.received > 120
    if (limited && (!peer.player.share || raw.length > 128)) return
    let event: ClientEvent
    try {
      event = JSON.parse(raw)
    } catch {
      return
    }
    if (limited && !(event?.type === 'share' && event.active === false)) return
    const { player } = peer
    switch (event?.type) {
      case 'ping':
        return send(socket, { type: 'pong' })
      case 'update':
        if (event.patch) this.update(peer, event.patch)
        return
      case 'share': {
        if (!Number.isSafeInteger(event.request) || typeof event.active !== 'boolean') return
        // Commit the exclusive slot before acknowledging. The sender will not
        // attach screen tracks to any peer until it receives this response.
        if (!event.active) return this.update(peer, { share: false })
        const accepted = player.presence === 'ok' && this.shareAvailable(peer)
        if (accepted) this.update(peer, { share: true })
        return send(socket, { type: 'share', request: event.request, accepted })
      }
      case 'sit': {
        if (!Number.isSafeInteger(event.request)) return
        const seat = seatById(event.seat)
        // No await between checking and taking a seat. A competing request
        // sees the new owner, including after Durable Object hibernation.
        if (
          !seat ||
          player.seat ||
          Math.hypot(player.x - seat.exit.x, player.z - seat.exit.z) > 0.15 ||
          [...this.peers.values()].some((p) => p.player.seat === seat.id)
        ) {
          return send(socket, { type: 'sit', request: event.request, accepted: false })
        }
        const patch = seatedPosition(seat)
        Object.assign(player, patch)
        persist(peer)
        this.broadcast({ type: 'update', id: from, patch }, socket)
        return send(socket, { type: 'sit', request: event.request, accepted: true })
      }
      case 'chat': {
        // Older clients send no ID. New ones keep the same random UUID across retries.
        const id = event.id === undefined ? crypto.randomUUID() : event.id
        if (
          typeof id !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
        )
          return
        const reject = () =>
          send(socket, { type: 'error', chatId: id, message: 'メッセージを送信できませんでした。' })
        if (
          typeof event.body !== 'string' ||
          !event.body.trim() ||
          event.body.length > 500 ||
          ++peer.posts > 5
        ) {
          return reject()
        }
        const result = this.store.chat({
          id,
          from,
          name: player.name,
          body: event.body.trim(),
          time: now,
        })
        if (!result) return reject()
        const eventToSend = { type: 'chat', message: result.message } as const
        if (result.created) return this.broadcast(eventToSend)
        return send(socket, eventToSend)
      }
      case 'reaction':
        if (reactions.includes(event.emoji) && ++peer.posts <= 5) {
          this.broadcast({ type: 'reaction', from, emoji: event.emoji })
        }
        return
      case 'knock': {
        const other = this.peers.get(event.to)
        if (
          !other ||
          other === peer ||
          other.socket.readyState !== WebSocket.OPEN ||
          other.player.presence !== 'ok' ||
          player.presence !== 'ok'
        )
          return send(socket, {
            type: 'error',
            message: '今はノックできません。在席状況を確認してください。',
          })
        if (now - peer.knocked < 3000)
          return send(socket, { type: 'error', message: 'ノックは3秒以上あけてください。' })
        peer.knocked = now
        persist(peer)
        send(other.socket, { type: 'knock', from })
        return send(socket, { type: 'knockSent', to: other.player.id })
      }
      case 'signal': {
        const other = this.peers.get(event.to)
        if (!other || other === peer || other.player.presence !== 'ok') return
        if (
          player.presence === 'ok' &&
          Math.hypot(player.x - other.player.x, player.z - other.player.z) <= 8.5
        ) {
          send(other.socket, { type: 'signal', from, data: event.data })
        }
      }
    }
  }
}

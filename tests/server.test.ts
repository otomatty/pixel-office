import { expect, setSystemTime, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { Room } from '../server/room'
import { canWalk, entrance, spawn } from '../src/layout'
import { seats, seatedPosition } from '../src/seats'
import type { Player, ServerEvent } from '../src/types'
import { defaultAvatar, defaultSettings } from '../src/types'
import { day, publicPlayer, Store } from '../server/store'
import { readProfileBody, sanitizePatch, validAvatar, validSettings } from '../server/validation'

// Exercise the actual SQLite queries using the synchronous subset of the Workers SQL API.
function sqlStorage() {
  const db = new Database(':memory:')
  db.exec('PRAGMA foreign_keys=ON')
  return {
    exec(statement: string, ...args: string[]) {
      if (statement.includes('CREATE TABLE')) return db.exec(statement)
      const rows = db.query(statement).all(...args)
      return {
        toArray: () => rows,
        one: () => {
          expect(rows).toHaveLength(1)
          return rows[0]
        },
      }
    },
  } as unknown as SqlStorage
}

function database() {
  return new Store(sqlStorage())
}

const owner = { email: 'owner@example.org', name: 'オーナー', sub: 'google-1' }
const member = { email: 'guest@example.org', name: 'メンバー', sub: 'google-2' }

test('only the bootstrap address and explicitly invited verified identities can enter', () => {
  const users = database()
  expect(users.google(member, owner.email)).toBeUndefined()
  const admin = users.google(owner, owner.email)!
  expect(admin.admin).toBe(true)
  expect(users.remove(admin.id)).toBe(false)
  expect(users.google(member, member.email)).toBeUndefined()
  expect(users.invite(member.email)?.invited).toBe(true)
  expect(users.invite(member.email)).toBeUndefined()
  const person = users.google(member, owner.email)!
  expect(person.first).toBe(true)
  expect(person).toMatchObject({ x: 0, z: 8.6 })
  expect(canWalk(person.x, person.z)).toBe(true)
  expect(person.admin).toBe(false)
  expect(users.google({ ...member, sub: 'other-google-user' }, owner.email)).toBeUndefined()
  expect(users.google(member, owner.email)?.id).toBe(person.id)
})

test('profile and position persist across sessions, revocation invalidates all tokens and anonymizes chat', () => {
  const db = database()
  const admin = db.google(owner, owner.email)!
  db.invite(member.email)
  const user = db.google(member, owner.email)!
  const first = db.login(user.id)
  const second = db.login(user.id)
  const settings = { ...defaultSettings, mic: 'device-A', distance: 20 }
  db.save({ ...user, first: false, settings })
  db.checkpoint({ ...publicPlayer(user), x: 1, z: 1, dir: 2, presence: 'focus' })
  expect(db.session(second)?.user).toMatchObject({
    x: 1,
    z: 1,
    dir: 2,
    presence: 'focus',
    settings,
    first: false,
  })
  const chat = { id: 'a', body: 'おはよう', from: user.id, name: user.name, time: Date.now() }
  db.chat(chat)
  db.chat({ ...chat, id: 'b', from: admin.id, time: Date.now() - 31 * day })
  expect(db.history()).toEqual([chat])
  expect(db.logout(first)).toBe(user.id)
  expect(db.logout(first)).toBeUndefined()
  expect(db.session(first)).toBeUndefined()
  expect(db.session(second)).toBeDefined()
  expect(db.remove(user.id)).toBe(true)
  expect(db.session(second)).toBeUndefined()
  expect(db.history()).toEqual([{ ...chat, name: '削除済みメンバー', from: '' }])
  expect(db.google(member, owner.email)).toBeUndefined()
})

test('WS patches only change allowed fields, enforce boundaries, and stop media on focus', () => {
  const player = publicPlayer(database().google(owner, owner.email)!)
  expect(player).not.toHaveProperty('email')
  expect(player).not.toHaveProperty('settings')
  expect(sanitizePatch(player, { x: 1000, z: 0 })).toBeUndefined()
  const attemptedRename = { x: 0, z: 1, id: 'fake', name: '偽名' }
  expect(sanitizePatch(player, attemptedRename)).toEqual({
    x: 0,
    z: 1,
  })
  expect(
    sanitizePatch(player, {
      presence: 'focus',
      speaking: true,
      share: true,
      video: true,
      audio: true,
    }),
  ).toEqual({ presence: 'focus', speaking: false, share: false, video: false, audio: false })
  expect(validAvatar({ ...defaultAvatar, base: 2 })).toBe(false)
  expect(validAvatar({ ...defaultAvatar, hair: 8 })).toBe(false)
  expect(validSettings({ ...defaultSettings, pitch: 70 })).toBe(false)
  expect(validSettings(defaultSettings)).toBe(true)
})

test('local demo allows isolated management trials, invited accounts keep normal permissions', () => {
  const db = database()
  const alice = db.demo('')!
  const bob = db.demo('')!
  expect(alice.admin && bob.admin).toBe(true)
  expect(alice).toMatchObject(spawn)
  expect(alice.id).not.toBe(bob.id)
  const id = db.invite(member.email)!.id
  expect(db.demo('', id)?.admin).toBe(false)
  expect(db.demo('', id)).toBeUndefined()
  const token = db.login(alice.id)
  db.cleanup(true)
  expect(db.members().map((m) => m.id)).toEqual([alice.id])
  expect(db.session(token)?.user.id).toBe(alice.id)
})

test('profile size limit counts streamed bytes and cancels oversized bodies', async () => {
  const input = 'あ'.repeat(2730) + 'AB'
  const bytes = new TextEncoder().encode(input)
  for (const overflow of [false, true]) {
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 1))
        controller.enqueue(bytes.slice(1))
        if (overflow) controller.enqueue(new Uint8Array(1))
        else controller.close()
      },
      cancel() {
        cancelled = true
      },
    })
    const request = new Request('https://office.example.org/api/profile', { method: 'PATCH', body })
    expect(await readProfileBody(request)).toBe(overflow ? null : input)
    expect(cancelled).toBe(overflow)
  }
})

test('knocks require both members to be available and rejected knocks consume no cooldown', () => {
  const received: string[] = []
  const replies: string[] = []
  const sockets = ['sender', 'recipient'].map((id) => ({
    id,
    readyState: WebSocket.OPEN,
    send(value: string) {
      if (id === 'recipient') received.push(value)
      else replies.push(value)
    },
    serializeAttachment() {},
    deserializeAttachment() {
      return { player: { id, presence: 'ok' }, expires: Date.now() + 60000, knocked: 0 }
    },
  }))
  const room = new Room({
    storage: { sql: { exec() {} } },
    getTags: (socket: { id: string }) => [socket.id],
    getWebSockets: () => sockets,
  } as unknown as DurableObjectState)
  const sender = room.peers.get('sender')!
  const recipient = room.peers.get('recipient')!
  const knock = () =>
    room.receive(sender.socket, JSON.stringify({ type: 'knock', to: 'recipient' }))
  for (const member of [sender, recipient]) {
    member.player.presence = 'focus'
    knock()
    member.player.presence = 'away'
    knock()
    member.player.presence = 'ok'
  }
  expect(received).toHaveLength(0)
  expect(replies).toHaveLength(4)
  expect(replies.every((message) => JSON.parse(message).type === 'error')).toBe(true)
  knock()
  expect(JSON.parse(replies.at(-1)!)).toEqual({ type: 'knockSent', to: 'recipient' })
  knock()
  expect(JSON.parse(replies.at(-1)!)).toMatchObject({
    type: 'error',
    message: expect.stringContaining('3秒'),
  })
  expect(received.map((message) => JSON.parse(message))).toEqual([
    { type: 'knock', from: 'sender' },
  ])
})

function connectedPair() {
  const sql = sqlStorage()
  const db = new Store(sql)
  const users = [db.demo('')!, db.demo('')!]
  const sockets = users.map((user) => {
    let state = {
      player: publicPlayer(user),
      expires: Date.now() + 60000,
      saved: Date.now(),
      knocked: 0,
    }
    return {
      id: user.id,
      messages: [] as ServerEvent[],
      readyState: WebSocket.OPEN as WebSocket['readyState'],
      close() {
        this.readyState = WebSocket.CLOSED
      },
      send(value: string) {
        this.messages.push(JSON.parse(value))
      },
      serializeAttachment(value: typeof state) {
        state = structuredClone(value)
      },
      deserializeAttachment() {
        return structuredClone(state)
      },
    }
  })
  const wake = () =>
    new Room({
      storage: { sql },
      getTags: (socket: { id: string }) => [socket.id],
      getWebSockets: () => sockets,
    } as unknown as DurableObjectState)
  return { users, sockets, wake }
}

test('着席は近くの空席だけに限定し、休止復帰・移動・退出で二重着席を防ぐ', () => {
  const seat = seats[0]
  const { users, sockets, wake } = connectedPair()
  let room = wake()
  const player = (i: number): Player => room.peers.get(users[i].id)!.player
  const send = (i: number, message: unknown) =>
    room.receive(room.peers.get(users[i].id)!.socket, JSON.stringify(message))
  const sit = (i: number, id = seat.id) => {
    send(i, { type: 'sit', seat: id, request: 15 })
    return sockets[i].messages.at(-1)
  }
  const denied: ServerEvent = { type: 'sit', request: 15, accepted: false }
  const granted = { ...denied, accepted: true }
  const move = { type: 'update', patch: seat.exit }
  expect(sit(0)).toEqual(denied)
  send(0, { type: 'update', patch: seatedPosition(seat) })
  expect(player(0).seat).toBeNull()
  for (const i of [0, 1]) send(i, move)
  expect(sit(0, 'invalid')).toEqual(denied)
  expect(sit(0)).toEqual(granted)
  room = wake()
  const sitting = seatedPosition(seat)
  expect(player(0)).toMatchObject(sitting)
  expect(sockets[1].messages.at(-1)).toEqual({ type: 'update', id: users[0].id, patch: sitting })
  expect(sit(1)).toEqual(denied)
  send(0, { type: 'update', patch: { dir: 1, seat: null, audio: true } })
  expect(player(0)).toMatchObject({ ...sitting, audio: true })
  room.updateProfile({ ...users[0], ...player(0), name: 'テスト' })
  expect(sockets[1].messages.at(-1)).toEqual({ type: 'join', player: player(0) })
  room = wake()
  expect(player(0)).toMatchObject({ ...sitting, name: 'テスト' })
  expect(sit(1)).toEqual(denied)
  send(0, move)
  expect(sockets[1].messages.at(-1)).toMatchObject({
    type: 'update',
    patch: { ...seat.exit, seat: null },
  })
  expect(sit(1)).toEqual(granted)
  room.close(room.peers.get(users[1].id)!.socket)
  expect(sit(0)).toEqual(granted)
})

test('着席中に設定や位置を保存しても次回は席のそばの歩ける床に立つ', () => {
  const store = database()
  const user = store.demo('')!
  const token = store.login(user.id)
  for (const [i, seat] of seats.entries()) {
    const active = { ...user, ...seatedPosition(seat) }
    if (i % 2) store.checkpoint(active)
    else store.save(active)
    const saved = store.session(token)!.user
    expect(saved).toMatchObject(seat.exit)
    expect(saved.seat).toBeFalsy()
  }
})

test('期限切れの受信者は休止から復帰した直後も配信対象外になる', () => {
  const now = Date.now()
  const sockets = ['sender', 'expired', 'active'].map((id, index) => ({
    id,
    events: [] as ServerEvent[],
    readyState: WebSocket.OPEN,
    send(value: string) {
      this.events.push(JSON.parse(value))
    },
    close() {},
    serializeAttachment() {},
    deserializeAttachment() {
      return {
        player: { id, presence: 'ok' },
        expires: now + [30000, -1, 20000][index],
        knocked: 0,
      }
    },
  }))
  const room = new Room({
    storage: { sql: { exec() {} } },
    getTags: (socket: { id: string }) => [socket.id],
    getWebSockets: () => sockets,
  } as unknown as DurableObjectState)
  room.receive(room.peers.get('sender')!.socket, JSON.stringify({ type: 'reaction', emoji: '👋' }))
  expect(sockets[1].events).toEqual([{ type: 'disconnect', code: 4001 }])
  expect(sockets[2].events).toEqual([
    { type: 'leave', id: 'expired' },
    { type: 'reaction', from: 'sender', emoji: '👋' },
  ])
  expect(room.nextExpiry(now + day)).toBe(now + 20000)
})

test('チャットの再送時は元の発言だけを確認し、別の投稿者や本文への差し替えを拒否する', () => {
  const store = database()
  const alice = store.demo('')!
  const bob = store.demo('')!
  const message = {
    id: crypto.randomUUID(),
    body: '会議を始めます',
    from: alice.id,
    name: alice.name,
    time: Date.now(),
  }
  expect(store.chat(message)).toEqual({ message, created: true })
  expect(store.chat({ ...message, time: message.time + 1000 })).toEqual({ message, created: false })
  expect(store.chat({ ...message, from: bob.id })).toBeUndefined()
  expect(store.chat({ ...message, body: '異なる本文' })).toBeUndefined()
  expect(store.history()).toEqual([message])
})

test('同時に画面共有を要求したときは一人だけが許可され、停止後に交代できる', () => {
  const {
    sockets: [a, b],
    wake,
  } = connectedPair()
  const room = wake()
  const send = (id: string, request: number, active: boolean) =>
    room.receive(room.peers.get(id)!.socket, JSON.stringify({ type: 'share', request, active }))
  send(a.id, 1, true)
  expect(a.messages.at(-1)).toEqual({ type: 'share', request: 1, accepted: true })
  send(a.id, 2, true)
  expect(a.messages.at(-1)).toEqual({ type: 'share', request: 2, accepted: true })
  const beforeDenial = a.messages.length
  const beforeReply = b.messages.length
  send(b.id, 3, true)
  expect(b.messages).toHaveLength(beforeReply + 1)
  expect(a.messages).toHaveLength(beforeDenial)
  expect(b.messages.at(-1)).toEqual({ type: 'share', request: 3, accepted: false })
  const second = room.peers.get(b.id)!
  room.receive(second.socket, JSON.stringify({ type: 'update', patch: { share: true } }))
  expect(b.messages.slice(-2)).toEqual([
    { type: 'update', id: b.id, patch: { share: false } },
    { type: 'error', message: '別のメンバーが画面を共有しています。' },
  ])
  expect(second.player.share).toBe(false)
  send(a.id, 4, false)
  second.player.presence = 'focus'
  send(b.id, 5, true)
  expect(b.messages.at(-1)).toEqual({ type: 'share', request: 5, accepted: false })
  second.player.presence = 'ok'
  send(b.id, 6, true)
  expect(b.messages.at(-1)).toEqual({ type: 'share', request: 6, accepted: true })
})

test('チャットの再送確認は本人だけに返し、不正な本文や ID では履歴を増やさない', () => {
  const {
    users,
    sockets: [sender, recipient],
    wake,
  } = connectedPair()
  const room = wake()
  const socket = room.peers.get(sender.id)!.socket
  const id = crypto.randomUUID()
  const chat = (body: string, key: string = id) =>
    room.receive(socket, JSON.stringify({ type: 'chat', id: key, body }))
  chat('  こんにちは  ')
  const [message] = room.store.history()
  expect(message).toMatchObject({ id, from: sender.id, name: users[0].name, body: 'こんにちは' })
  const echo: ServerEvent = { type: 'chat', message }
  expect(sender.messages).toEqual([echo])
  chat('こんにちは')
  expect(sender.messages).toEqual([echo, echo])
  chat('改変')
  expect(sender.messages.at(-1)).toMatchObject({ type: 'error', chatId: id })
  for (const invalid of ['bad-id', 'x' + id, id + 'x', [id]]) {
    room.receive(socket, JSON.stringify({ type: 'chat', id: invalid, body: '無効' }))
  }
  expect(sender.messages).toHaveLength(3)
  const malformedId = crypto.randomUUID()
  room.receive(socket, JSON.stringify({ type: 'chat', id: malformedId, body: 123 }))
  expect(sender.messages.at(-1)).toEqual({
    type: 'error',
    chatId: malformedId,
    message: 'メッセージを送信できませんでした。',
  })
  for (const body of [' ', 'あ'.repeat(501)]) {
    const key = crypto.randomUUID()
    chat(body, key)
    expect(sender.messages.at(-1)).toMatchObject({ type: 'error', chatId: key })
  }
  expect(recipient.messages).toEqual([echo])
  expect(room.store.history()).toEqual([message])
})

test('リアクションとチャットは合わせて毎秒5件まで配信する', () => {
  const {
    sockets: [sender, recipient],
    wake,
  } = connectedPair()
  const room = wake()
  const peer = room.peers.get(sender.id)!
  const send = (message: unknown) => room.receive(peer.socket, JSON.stringify(message))
  for (let i = 0; i < 4; i++) send({ type: 'reaction', emoji: '👏' })
  send({ type: 'chat', body: 'あ'.repeat(500) })
  expect(recipient.messages.at(-1)).toMatchObject({ type: 'chat' })
  const id = crypto.randomUUID()
  send({ type: 'chat', id, body: '制限中' })
  expect(sender.messages.at(-1)).toMatchObject({ type: 'error', chatId: id })
  send({ type: 'reaction', emoji: '👍' })
  expect(recipient.messages).toHaveLength(5)
  peer.window -= 1000
  send({ type: 'chat', id, body: '再送' })
  expect(recipient.messages.at(-1)).toMatchObject({ type: 'chat', message: { id, body: '再送' } })
})

test('不正なフレームを破棄し、在席中の近くの相手だけに通話の接続情報を送る', () => {
  const {
    sockets: [sender, recipient],
    wake,
  } = connectedPair()
  const room = wake()
  const peer = room.peers.get(sender.id)!
  const other = room.peers.get(recipient.id)!
  const ping = JSON.stringify({ type: 'ping' })
  for (const raw of [
    new ArrayBuffer(1),
    '{',
    'null',
    '{"type":"update"}',
    '{"type":"update","patch":{}}',
    ping.padEnd(32769),
  ])
    room.receive(peer.socket, raw)
  expect(sender.messages).toEqual([])
  room.receive(peer.socket, ping.padEnd(32768))
  expect(sender.messages).toEqual([{ type: 'pong' }])
  const data = { candidate: 'test' }
  const signal = (to = recipient.id) =>
    room.receive(peer.socket, JSON.stringify({ type: 'signal', to, data }))
  signal(sender.id)
  signal('missing')
  peer.player.x = 1
  other.player.x = peer.player.x + 8.51
  signal()
  other.player.x = peer.player.x + 8.5
  for (const player of [peer.player, other.player]) {
    player.presence = 'focus'
    signal()
    player.presence = 'ok'
  }
  expect(recipient.messages).toEqual([])
  expect(sender.messages).toEqual([{ type: 'pong' }])
  signal()
  expect(recipient.messages).toEqual([{ type: 'signal', from: sender.id, data }])
})

test('同じ Google アカウントの二重登録を防ぎ、再入室時に視点を補正して配信を停止する', () => {
  const db = database()
  const admin = db.google(owner, '  OWNER@example.org  ')!
  expect(db.invite(member.email)).toMatchObject({ name: 'guest', invited: true, admin: false })
  expect(db.google({ ...member, sub: owner.sub }, owner.email)).toBeUndefined()
  expect(db.members().map((m) => m.admin)).toEqual([true, false])
  const user = db.google(member, owner.email)!
  const token = db.login(user.id)
  expect(db.session(token)?.user).toMatchObject(entrance)
  db.save({
    ...user,
    settings: { ...user.settings, yaw: 1.48 },
    audio: true,
    video: true,
    share: true,
    speaking: true,
  })
  expect(db.session(token)?.user).toMatchObject({
    settings: { yaw: Math.PI / 2 },
    audio: false,
    video: false,
    share: false,
    speaking: false,
  })
  const first = { id: 'a', body: 'A', from: admin.id, name: admin.name, time: Date.now() }
  const second = { ...first, id: 'b', body: 'B' }
  db.chat(first)
  db.chat(second)
  db.cleanup()
  expect(db.members()).toHaveLength(2)
  expect(db.history()).toEqual([first, second])
})

test('デモの初回名は重複せず、再訪時と招待からの入室時に権限を維持する', () => {
  const db = database()
  const demo = Array.from({ length: 11 }, () => db.demo('', '1')!)
  expect(new Set(demo.map((p) => p.name)).size).toBe(11)
  for (const user of demo) {
    expect(user.name.trim().length).toBeGreaterThan(0)
    expect(user.email).toEndWith('@demo.invalid')
    expect(user.first).toBe(false)
    expect(db.demo(user.id)).toEqual(user)
  }
  expect(demo[0].name).not.toStartWith('メンバー')
  expect(demo[10].name).toMatch(/^メンバー[0-9a-f]{3}$/)
  const invite = db.invite('a'.repeat(30) + '@example.org')!
  expect(db.demo('', invite.id)).toMatchObject({ name: 'a'.repeat(24), admin: false })
  const second = db.invite(member.email)!
  expect(db.demo('', second.id)).toMatchObject({ name: 'guest', admin: false })
})

test('再接続時は旧接続を失効させ、位置を引き継いでも配信は再開しない。満員時は入室を拒否する', () => {
  class Socket {
    readyState: WebSocket['readyState'] = WebSocket.OPEN
    tags: string[] = []
    messages: ServerEvent[] = []
    attachment: unknown
    closed?: { code: number; reason: string }
    send(raw: string) {
      this.messages.push(JSON.parse(raw))
    }
    close(code: number, reason: string) {
      this.closed = { code, reason }
    }
    serializeAttachment(state: unknown) {
      this.attachment = structuredClone(state)
    }
    deserializeAttachment() {
      return structuredClone(this.attachment)
    }
  }
  class Pair {
    0 = {}
    1 = new Socket()
  }
  const sql = sqlStorage()
  const sockets: Socket[] = []
  const ctx = {
    storage: { sql },
    getWebSockets: () => sockets,
    getTags: (socket: Socket) => socket.tags,
    acceptWebSocket(socket: Socket, tags: string[]) {
      socket.tags = tags
      sockets.push(socket)
    },
  } as unknown as DurableObjectState
  const original = Object.getOwnPropertyDescriptor(globalThis, 'WebSocketPair')
  Object.defineProperty(globalThis, 'WebSocketPair', { configurable: true, value: Pair })
  try {
    const room = new Room(ctx)
    const alice = room.store.demo('')!
    const bob = room.store.demo('')!
    const expires = Date.now() + 60000
    const connect = (user: typeof alice) => {
      const response = room.connect({ ...user }, user.id, expires)
      expect(response.status).toBe(101)
      const socket = sockets.at(-1)!
      expect(socket.tags).toEqual([user.id])
      return socket
    }
    const old = connect(alice)
    expect(old.messages).toEqual([{ type: 'init', players: [publicPlayer(alice)], messages: [] }])
    const member = connect(bob)
    const other = room.peers.get(bob.id)!.player
    expect(other.x).not.toBe(alice.x)
    expect(old.messages.at(-1)).toEqual({ type: 'join', player: other })
    expect(member.messages).toHaveLength(1)
    const stale = room.peers.get(alice.id)!.socket
    const patch = { z: 2, dir: 1, audio: true, video: true, share: true, speaking: true }
    room.receive(stale, JSON.stringify({ type: 'update', patch }))
    const current = connect(alice)
    expect(old.messages.at(-1)).toEqual({ type: 'disconnect', code: 4002 })
    expect(old.closed).toEqual({ code: 4002, reason: 'replaced' })
    expect(current.attachment).toMatchObject({
      player: { ...publicPlayer(alice), z: 2, dir: 1 },
      expires,
    })
    room.receive(stale, '{"type":"ping"}')
    expect(old.messages.at(-1)?.type).toBe('disconnect')
    room.close(stale)
    expect(room.peers.size).toBe(2)
    room.revoke(alice.id)
    expect(current.closed).toEqual({ code: 4001, reason: 'revoked' })

    // The new tab can join before the previous close callback runs.
    sockets.length = 0
    const closing = connect(alice)
    const previous = room.peers.get(alice.id)!.socket
    room.receive(previous, JSON.stringify({ type: 'update', patch: { z: 3 } }))
    closing.readyState = WebSocket.CLOSING
    const resumed = new Room(ctx)
    const updated = { ...alice, name: '再入室', avatar: { ...alice.avatar, hair: 4 } }
    resumed.store.save(updated)
    resumed.updateProfile(updated)
    resumed.connect({ ...updated }, 'fresh', expires)
    expect(resumed.peers.get(alice.id)!.player).toMatchObject({
      z: 3,
      name: updated.name,
      avatar: updated.avatar,
    })
    resumed.close(previous)
    expect(resumed.peers.get(alice.id)!.token).toBe('fresh')

    // The old socket can still be CLOSING when its replacement has gone.
    const token = resumed.store.login(alice.id)
    const fresh = resumed.peers.get(alice.id)!.socket
    resumed.connect({ ...bob }, 'observer', expires)
    const observer = sockets.at(-1)!
    resumed.receive(fresh, JSON.stringify({ type: 'update', patch: { z: 4 } }))
    resumed.close(fresh)
    sockets.splice(0, sockets.length, closing, observer)
    const awakened = new Room(ctx)
    awakened.close(previous)
    expect(awakened.store.session(token)!.user.z).toBe(4)
    expect(observer.messages.filter((m) => m.type === 'leave')).toEqual([
      { type: 'leave', id: alice.id },
    ])

    // Simulate 50 already connected members after hibernation.
    sockets.length = 0
    for (let i = 0; i < 50; i++) {
      const socket = new Socket()
      socket.serializeAttachment({ player: { ...publicPlayer(alice), id: String(i) }, expires })
      sockets.push(socket)
    }
    const full = new Room(ctx)
    full.connect(alice, 'token', expires)
    const rejected = sockets.at(-1)!
    expect(rejected.messages).toEqual([
      { type: 'error', message: 'オフィスが満員です。' },
      { type: 'disconnect', code: 4003 },
    ])
    expect(rejected.closed).toEqual({ code: 4003, reason: 'full' })
    expect(full.peers.size).toBe(50)
  } finally {
    if (original) Object.defineProperty(globalThis, 'WebSocketPair', original)
    else Reflect.deleteProperty(globalThis, 'WebSocketPair')
  }
})

test('移動は10秒間隔と退出時に保存し、在席・アバター変更はすぐに保存する', () => {
  const now = Date.now()
  setSystemTime(now)
  try {
    const {
      sockets: [sender],
      wake,
    } = connectedPair()
    const room = wake()
    const peer = room.peers.get(sender.id)!
    const token = room.store.login(sender.id)
    const saved = () => room.store.session(token)!.user
    const update = (patch: unknown) =>
      room.receive(peer.socket, JSON.stringify({ type: 'update', patch }))
    setSystemTime(now + 9999)
    update({ z: 2 })
    expect(saved().z).toBe(spawn.z)
    setSystemTime(now + 10000)
    update({ z: 3 })
    expect(saved().z).toBe(3)
    update({ z: 4 })
    expect(saved().z).toBe(3)
    update({ presence: 'away' })
    expect(saved()).toMatchObject({ z: 4, presence: 'away' })
    const avatar = { ...defaultAvatar, hair: 5 }
    update({ avatar })
    expect(saved().avatar).toEqual(avatar)
    update({ z: 5 })
    room.close(peer.socket)
    expect(saved().z).toBe(5)
  } finally {
    setSystemTime()
  }
})

test('不正な共有・着席要求は無視し、処理するメッセージは毎秒120件に制限する', () => {
  const {
    sockets: [sender, other],
    wake,
  } = connectedPair()
  const room = wake()
  const peer = room.peers.get(sender.id)!
  const send = (event: unknown) => room.receive(peer.socket, JSON.stringify(event))
  send({ type: 'share', request: 1.5, active: true })
  send({ type: 'share', request: 1, active: 'true' })
  send({ type: 'share', request: 1, active: false })
  send({ type: 'sit', seat: seats[0].id, request: 'a' })
  expect(sender.messages).toEqual([])
  expect(other.messages).toEqual([])
  peer.window -= 1000
  for (let i = 0; i < 121; i++) send({ type: 'ping' })
  expect(sender.messages).toHaveLength(120)
  peer.window -= 1000
  send({ type: 'ping' })
  expect(sender.messages).toHaveLength(121)
})

test('自分や切断済みの相手にはノックできず、休止復帰後も3秒の間隔を守る', () => {
  const now = Date.now()
  setSystemTime(now)
  try {
    const {
      sockets: [sender, recipient],
      wake,
    } = connectedPair()
    let room = wake()
    const knock = (to: string) =>
      room.receive(room.peers.get(sender.id)!.socket, JSON.stringify({ type: 'knock', to }))
    knock(sender.id)
    knock('missing')
    recipient.readyState = WebSocket.CLOSED
    knock(recipient.id)
    const denied = {
      type: 'error' as const,
      message: '今はノックできません。在席状況を確認してください。',
    }
    expect(sender.messages).toEqual([denied, denied, denied])
    recipient.readyState = WebSocket.OPEN
    knock(recipient.id)
    room = wake()
    setSystemTime(now + 2999)
    knock(recipient.id)
    expect(sender.messages.at(-1)?.type).toBe('error')
    expect(recipient.messages).toHaveLength(1)
    setSystemTime(now + 3000)
    knock(recipient.id)
    expect(sender.messages.at(-1)).toEqual({ type: 'knockSent', to: recipient.id })
    expect(recipient.messages).toHaveLength(2)
  } finally {
    setSystemTime()
  }
})

test('同じ位置や機器の再通知は省き、変更と集中時の配信停止を休止後も維持する', () => {
  const {
    sockets: [sender, other],
    wake,
  } = connectedPair()
  let room = wake()
  const update = (patch: unknown) =>
    room.receive(room.peers.get(sender.id)!.socket, JSON.stringify({ type: 'update', patch }))
  const first = { x: 0, z: 2, audio: true, video: true, share: true, speaking: true }
  update(first)
  update(first)
  room = wake()
  update(first)
  expect(other.messages).toEqual([{ type: 'update', id: sender.id, patch: first }])
  update({ ...first, speaking: false })
  expect(other.messages.at(-1)).toEqual({
    type: 'update',
    id: sender.id,
    patch: { speaking: false },
  })
  update({ presence: 'focus' })
  expect(other.messages.at(-1)).toEqual({
    type: 'update',
    id: sender.id,
    patch: { presence: 'focus', audio: false, video: false, share: false },
  })
  expect(wake().peers.get(sender.id)!.player).toMatchObject({
    presence: 'focus',
    audio: false,
    video: false,
    share: false,
    speaking: false,
  })
  expect(sender.messages).toEqual([])
  other.readyState = WebSocket.CLOSED
  update({ presence: 'ok' })
  expect(other.messages.length).toBe(3)
})

test('片方の座標だけが変わっても位置は常に一組で送り、向きだけの変更には含めない', () => {
  const {
    sockets: [sender, other],
    wake,
  } = connectedPair()
  const room = wake()
  const move = (patch: unknown) =>
    room.receive(room.peers.get(sender.id)!.socket, JSON.stringify({ type: 'update', patch }))
  move({ x: 1, audio: false, dir: 0 })
  move({ z: 2 })
  move({ x: 1, z: 2, dir: 1 })
  move({ dir: 1 })
  expect(other.messages).toEqual([
    { type: 'update', id: sender.id, patch: { x: 1, z: spawn.z } },
    { type: 'update', id: sender.id, patch: { x: 1, z: 2 } },
    { type: 'update', id: sender.id, patch: { dir: 1 } },
  ])
})

test('休止復帰時は切断中や状態がない接続を復元せず、退出済みのメンバー更新を無視する', () => {
  const { users, sockets, wake } = connectedPair()
  sockets[0].readyState = WebSocket.CLOSING
  const room = wake()
  expect([...room.peers.keys()]).toEqual([users[1].id])
  room.revoke(users[0].id)
  room.updateProfile(users[0])
  expect(sockets[1].messages).toEqual([])
  const empty = new Room({
    storage: { sql: sqlStorage() },
    getWebSockets: () => [{ readyState: WebSocket.OPEN, deserializeAttachment: () => null }],
  } as unknown as DurableObjectState)
  expect(empty.peers.size).toBe(0)
})

test('休止中に切断した接続の最終位置と退出通知を一度だけ処理する', () => {
  const {
    sockets: [a, b],
    wake,
  } = connectedPair()
  const room = wake()
  const socket = room.peers.get(a.id)!.socket
  const token = room.store.login(a.id)
  room.receive(socket, JSON.stringify({ type: 'update', patch: { z: 2 } }))
  expect(room.store.session(token)!.user.z).toBe(spawn.z)
  a.readyState = WebSocket.CLOSING
  const resumed = wake()
  expect(resumed.peers.has(a.id)).toBe(false)
  resumed.close(socket)
  resumed.close(socket)
  expect(resumed.store.session(token)!.user.z).toBe(2)
  expect(b.messages.filter((m) => m.type === 'leave')).toEqual([{ type: 'leave', id: a.id }])
})

test('退出待ちに保存したアバターを最後の位置保存で巻き戻さない', () => {
  const { sockets, wake } = connectedPair()
  const [a, b] = sockets
  const room = wake()
  const socket = room.peers.get(a.id)!.socket
  const token = room.store.login(a.id)
  room.receive(socket, JSON.stringify({ type: 'update', patch: { z: 3, dir: 1 } }))
  a.readyState = WebSocket.CLOSING
  const resumed = wake()
  const user = resumed.store.session(token)!.user
  const avatar = { ...user.avatar, hair: (user.avatar.hair + 1) % 8 }
  const updated = { ...user, name: '変更後', avatar }
  resumed.store.save(updated)
  resumed.updateProfile(updated)
  expect(b.messages.some((event) => event.type === 'join')).toBe(false)
  // The object may hibernate a second time before the close event arrives.
  const next = wake()
  next.close(socket)
  expect(next.store.session(token)!.user).toMatchObject({ name: '変更後', avatar, z: 3, dir: 1 })
})

test('期限ちょうどに接続を失効させ、切断開始後は個別の応答も送らない', () => {
  const {
    sockets: [a, b],
    wake,
  } = connectedPair()
  const room = wake()
  const peer = room.peers.get(a.id)!
  a.readyState = WebSocket.CLOSING
  room.receive(peer.socket, '{"type":"ping"}')
  expect(a.messages).toEqual([])
  const expires = Date.now() + 1000
  peer.expires = expires
  room.revokeExpired(expires - 1)
  expect(room.peers.size).toBe(2)
  room.revokeExpired(expires)
  expect(room.peers.has(a.id)).toBe(false)
  expect(b.messages).toEqual([{ type: 'leave', id: a.id }])
  expect(a.messages).toEqual([])
})

test('すべてのリアクションに対応し、未対応の絵文字を除いて毎秒5回まで許可する', () => {
  const {
    sockets: [sender, recipient],
    wake,
  } = connectedPair()
  const room = wake()
  const peer = room.peers.get(sender.id)!
  const emoji = ['👋', '👍', '❤️', '👏', '🎉', '☕', '😂', '💡']
  const send = (value: string) =>
    room.receive(peer.socket, JSON.stringify({ type: 'reaction', emoji: value }))
  send('❓')
  emoji.slice(0, 6).forEach(send)
  expect(recipient.messages).toHaveLength(5)
  peer.window -= 1000
  emoji.slice(5).forEach(send)
  expect(recipient.messages).toEqual(
    emoji.map((value) => ({ type: 'reaction', from: sender.id, emoji: value })),
  )
})

test('対象外のバイナリや長すぎるフレームは有効なメッセージの枠を消費しない', () => {
  const {
    sockets: [sender],
    wake,
  } = connectedPair()
  const room = wake()
  const peer = room.peers.get(sender.id)!
  for (let i = 0; i < 120; i++) {
    room.receive(peer.socket, new ArrayBuffer(1))
    room.receive(peer.socket, ' '.repeat(32769))
  }
  room.receive(peer.socket, '{"type":"ping"}')
  expect(sender.messages).toEqual([{ type: 'pong' }])
})

test('着席は座席の出口から15 cmまでとし、境界を越えたら拒否する', () => {
  const {
    sockets: [sender],
    wake,
  } = connectedPair()
  const room = wake()
  const peer = room.peers.get(sender.id)!
  const seat = seats.find((s) => s.id === 'stool-1')!
  for (const offset of [0.151, 0.15]) {
    const patch = { ...seat.exit, z: seat.exit.z + offset }
    room.receive(peer.socket, JSON.stringify({ type: 'update', patch }))
    expect(peer.player).toMatchObject(patch)
    room.receive(peer.socket, JSON.stringify({ type: 'sit', request: 1, seat: seat.id }))
    expect(sender.messages.at(-1)).toEqual({ type: 'sit', request: 1, accepted: offset === 0.15 })
  }
})

test('デモと招待の識別子を Google の識別子と別に扱う', () => {
  const db = database()
  const demo = db.demo('')!
  const invited = db.invite(member.email)!
  db.demo('', invited.id)
  for (const [email, sub] of [
    [demo.email, demo.email.split('@')[0]],
    [member.email, invited.id],
  ]) {
    expect(db.google({ ...member, email, sub }, owner.email)).toBeUndefined()
  }
})

test('通信が集中した直後の共有停止で次の発表者に交代できる', () => {
  const {
    sockets: [a, b],
    wake,
  } = connectedPair()
  const room = wake()
  const first = room.peers.get(a.id)!.socket
  const second = room.peers.get(b.id)!.socket
  const now = Date.now()
  setSystemTime(now)
  try {
    const send = (event: unknown) => room.receive(first, JSON.stringify(event))
    send({ type: 'share', active: true, request: 1 })
    expect(a.messages.at(-1)).toMatchObject({ type: 'share', accepted: true })
    const signal = { type: 'signal', to: b.id, data: { session: 'test', candidate: {} } }
    for (let i = 1; i < 120; i++) send(signal)
    const replies = a.messages.length
    send({ type: 'ping' })
    send({ type: 'share', active: true, request: 2 })
    send({ type: 'update', patch: { share: false } })
    send({ type: 'share', active: false, request: 'invalid' })
    const stop = JSON.stringify({ type: 'share', active: false, request: 2 })
    room.receive(first, stop.padEnd(129))
    expect(a.messages).toHaveLength(replies)
    expect(room.peers.get(a.id)!.player.share).toBe(true)
    room.receive(first, stop.padEnd(128))
    expect(b.messages.at(-1)).toEqual({ type: 'update', id: a.id, patch: { share: false } })
    expect(wake().peers.get(a.id)!.player.share).toBe(false)
    send({ type: 'share', active: true, request: 3 })
    expect(a.messages).toHaveLength(replies)
    setSystemTime(now + 1500)
    room.receive(second, JSON.stringify({ type: 'share', active: true, request: 1 }))
    expect(b.messages.at(-1)).toMatchObject({ type: 'share', accepted: true })
  } finally {
    setSystemTime()
  }
})

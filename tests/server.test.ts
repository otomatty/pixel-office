import { createHash } from 'node:crypto'
import { expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { Room, placePlayer } from '../server/room'
import { canWalk, spawn } from '../src/layout'
import { seats, seatedPosition } from '../src/seats'
import type { Player, ServerEvent } from '../src/types'
import { defaultAvatar, defaultSettings } from '../src/types'
import { day, publicPlayer, Store } from '../server/store'
import { readProfileBody, sanitizePatch, validAvatar, validSettings } from '../server/validation'
import { googleIdentity, startGoogle } from '../server/google'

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
  db.logout(first)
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

test('Google OAuth requires matching browser state and S256 PKCE', async () => {
  const credentials = { GOOGLE_CLIENT_ID: 'example', GOOGLE_CLIENT_SECRET: 'unused' }
  const origin = 'https://office.example.org'
  const response = await startGoogle(origin, credentials)
  const params = new URL(response.headers.get('Location')!).searchParams
  expect(params.get('redirect_uri')).toBe(origin + '/api/callback')
  expect(params.get('code_challenge_method')).toBe('S256')
  const oauth = response.headers.get('Set-Cookie')!
  expect(oauth).toContain('HttpOnly; Secure; SameSite=Lax')
  expect(oauth).toContain(params.get('state')!)
  const verifier = oauth.split(';')[0].split('.')[1]
  expect(params.get('code_challenge')).toBe(
    createHash('sha256').update(verifier).digest('base64url'),
  )
  const callback = new Request(origin + '/api/callback?state=invalid&code=example', {
    headers: { Cookie: oauth },
  })
  expect(await googleIdentity(callback, credentials)).toBeUndefined()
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

test('fifty clients joining together land on separate walkable spots', () => {
  const occupied: (typeof spawn)[] = []
  for (let i = 0; i < 50; i++) {
    const p = placePlayer(spawn, occupied)
    expect(canWalk(p.x, p.z)).toBe(true)
    expect(occupied.every((other) => Math.hypot(other.x - p.x, other.z - p.z) >= 1.1)).toBe(true)
    occupied.push(p)
  }
  expect(occupied[0]).toEqual(spawn)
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
    let state = { player: publicPlayer(user), expires: Date.now() + 60000 }
    return {
      id: user.id,
      messages: [] as ServerEvent[],
      readyState: WebSocket.OPEN,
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
  const sitting = seatedPosition(seat)
  expect(player(0)).toMatchObject(sitting)
  expect(sockets[1].messages.at(-1)).toEqual({ type: 'update', id: users[0].id, patch: sitting })
  expect(sit(1)).toEqual(denied)
  send(0, { type: 'update', patch: { dir: 1, seat: null, audio: true } })
  expect(player(0)).toMatchObject({ ...sitting, audio: true })
  room.updateProfile({ ...users[0], ...player(0), name: 'テスト' })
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
  const sockets = ['a', 'b'].map((id) => ({
    id,
    readyState: WebSocket.OPEN,
    events: [] as ServerEvent[],
    send(value: string) {
      this.events.push(JSON.parse(value))
    },
    serializeAttachment() {},
    deserializeAttachment() {
      return {
        player: { id, presence: 'ok', share: false },
        expires: Date.now() + 60000,
        saved: Date.now(),
      }
    },
  }))
  const room = new Room({
    storage: { sql: { exec() {} } },
    getTags: (socket: { id: string }) => [socket.id],
    getWebSockets: () => sockets,
  } as unknown as DurableObjectState)
  const send = (id: string, request: number, active: boolean) =>
    room.receive(room.peers.get(id)!.socket, JSON.stringify({ type: 'share', request, active }))
  send('a', 1, true)
  send('b', 2, true)
  expect(sockets[0].events.at(-1)).toEqual({ type: 'share', request: 1, accepted: true })
  expect(sockets[1].events.at(-1)).toEqual({ type: 'share', request: 2, accepted: false })
  expect(room.peers.get('b')!.player.share).toBe(false)
  send('a', 3, false)
  send('b', 4, true)
  expect(sockets[1].events.at(-1)).toEqual({ type: 'share', request: 4, accepted: true })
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
  chat('無効', 'bad-id')
  expect(sender.messages).toHaveLength(3)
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
  for (const raw of [new ArrayBuffer(1), '{', ping.padEnd(32769)]) room.receive(peer.socket, raw)
  expect(sender.messages).toEqual([])
  room.receive(peer.socket, ping.padEnd(32768))
  expect(sender.messages).toEqual([{ type: 'pong' }])
  const data = { candidate: 'test' }
  const signal = (to = recipient.id) =>
    room.receive(peer.socket, JSON.stringify({ type: 'signal', to, data }))
  signal(sender.id)
  signal('missing')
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

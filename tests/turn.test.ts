import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { TurnIssuer, turnKey } from '../server/turn'
import { TurnClient } from '../src/turn'
import type { TurnLease } from '../src/types'

const key = { id: 'a'.repeat(32), token: 'b'.repeat(64) }
const stun = { urls: ['stun:stun.cloudflare.com:3478'] }
const relay = {
  urls: [
    'turn:turn.cloudflare.com:3478?transport=udp',
    'turn:turn.cloudflare.com:3478?transport=tcp',
    'turns:turn.cloudflare.com:443?transport=tcp',
  ],
  username: 'temporary-user',
  credential: 'temporary-password',
}
const iceServers = [stun, relay]
const lease = { iceServers, expiresIn: 3600 }
const start = Date.UTC(2026, 11, 14)
const advance = (seconds: number) => setSystemTime(start + seconds * 1000)
afterEach(() => {
  setSystemTime()
})

test('TURN の管理キーは安全な形式の組に限り、公開用の認証情報と区別する', () => {
  const env = { TURN_KEY_ID: key.id, TURN_KEY_API_TOKEN: key.token }
  expect(turnKey(env)).toEqual(key)
  for (const id of [undefined, '', key.id + '/', 'x'.repeat(32), 'a'.repeat(31)]) {
    expect(turnKey({ ...env, TURN_KEY_ID: id })).toBeUndefined()
  }
  for (const token of [undefined, '', 'a'.repeat(31), key.token + '\n', key.token + ' ']) {
    expect(turnKey({ ...env, TURN_KEY_API_TOKEN: token })).toBeUndefined()
  }
})

test('発行先と TTL はサーバー側で固定し、許可した ICE フィールドだけを返す', async () => {
  advance(0)
  const issuer = new TurnIssuer()
  const result = await issuer.issue('a', key, async (url, init) => {
    expect(url).toBe(
      'https://rtc.live.cloudflare.com/v1/turn/keys/' +
        key.id +
        '/credentials/generate-ice-servers',
    )
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('manual')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer ' + key.token)
    expect(JSON.parse(String(init.body))).toEqual({ ttl: 3600 })
    return Response.json(
      {
        iceServers: [
          { ...stun, credential: 'ignored' },
          { ...relay, metadata: key.token },
        ],
        key: key.token,
      },
      { status: 201 },
    )
  })
  expect(result).toEqual(lease)
})

test('同時発行を抑制し、アカウントを分離し、期限の10分前に更新する', async () => {
  advance(0)
  let calls = 0
  const issuer = new TurnIssuer()
  const get = (id = 'a') =>
    issuer.issue(id, key, async () => {
      calls++
      return Response.json({ iceServers })
    })
  const pending = get()
  expect(await get()).toBeUndefined()
  expect(await pending).toEqual(lease)
  advance(100)
  expect((await get())?.expiresIn).toBe(3500)
  expect(calls).toBe(1)
  expect(await get('b')).toEqual(lease)
  advance(2999)
  expect((await get())?.expiresIn).toBe(601)
  expect(calls).toBe(2)
  advance(3000)
  expect(await get()).toEqual(lease)
  expect(calls).toBe(3)
  advance(7000)
  expect(await get()).toEqual(lease)
  expect(calls).toBe(4)
  const removed = get('c')
  issuer.forget('c')
  expect(await removed).toBeUndefined()
})

test('発行障害・不正な発行結果は秘匿し、短時間の再要求を抑える', async () => {
  for (const response of [
    () => {
      throw Error(key.token)
    },
    () => new Response(key.token, { status: 403 }),
    () => Response.redirect('https://example.org/'),
    () => new Response('invalid json'),
    ...[
      null,
      {},
      { iceServers: [stun] },
      { iceServers: [{ urls: relay.urls }] },
      { iceServers: [{ ...relay, urls: 'turn:example.org:3478' }] },
      { iceServers: [{ ...relay, credential: key.token }] },
      { iceServers: [{ ...relay, username: 'Bearer ' + key.token }] },
      { iceServers: [{ ...relay, urls: 'turn:turn.cloudflare.com.evil.invalid:443' }] },
    ].map((body) => () => Response.json(body)),
  ]) {
    advance(0)
    const issuer = new TurnIssuer()
    expect(await issuer.issue('a', key, async () => response())).toBeUndefined()
    const retry = () => issuer.issue('a', key, async () => Response.json({ iceServers }))
    advance(29)
    expect(await retry()).toBeUndefined()
    advance(30)
    expect(await retry()).toEqual(lease)
  }
})

test('通話と診断で発行要求を共有し、再取得の失敗後も期限までは現在の設定を使う', async () => {
  advance(0)
  let calls = 0,
    warnings = 0
  const changes: RTCIceServer[][] = []
  const client = new TurnClient(
    async () => {
      calls++
      if (calls === 2 || calls === 3) throw Error('offline')
      return lease
    },
    (servers) => changes.push(servers),
    () => {
      warnings++
    },
  )
  expect(client.status).toBe('未取得')
  const first = client.ensure()
  expect(client.ensure()).toBe(first)
  expect(client.status).toBe('取得中')
  expect(await client.forTest()).toEqual(iceServers)
  expect(client.status).toBe('残り約60分')
  advance(2999)
  await client.ensure()
  expect(calls).toBe(1)
  advance(3000)
  expect(await client.forTest()).toEqual(iceServers)
  expect(client.status).toBe('更新待ち')
  expect(warnings).toBe(1)
  advance(3029)
  await client.ensure()
  expect(calls).toBe(2)
  advance(3030)
  await client.ensure()
  expect(warnings).toBe(1)
  expect(changes).toEqual([iceServers])
  advance(3060)
  await client.ensure()
  expect(client.remaining).toBe(3600)
  expect(changes).toEqual([iceServers, iceServers])
  client.reset()
  expect(client.remaining).toBe(0)
  expect(changes.at(-1)).toEqual([])
})

test('休止中に期限が切れた場合や不正な応答では古い認証情報を使わない', async () => {
  advance(0)
  const changes: RTCIceServer[][] = []
  let calls = 0
  const client = new TurnClient(
    async () => {
      if (++calls === 1) return { ...lease, expiresIn: 60 }
      if (calls === 2) return { ...lease, expiresIn: -1 }
      return { iceServers: [stun], expiresIn: 3600 }
    },
    (servers) => changes.push(servers),
    () => {},
  )
  await client.ensure()
  advance(47)
  await client.ensure()
  expect(calls).toBe(1)
  advance(48)
  await client.ensure()
  expect(calls).toBe(2)
  advance(60)
  expect(await client.forTest()).toBeUndefined()
  expect(client.status).toBe('取得失敗')
  advance(90)
  expect(await client.forTest()).toBeUndefined()
  expect(changes).toEqual([iceServers, []])
})

test('退出・切断後に届いた古い発行結果は、新しい入室の設定を上書きしない', async () => {
  let complete!: (value: TurnLease) => void
  let signal!: AbortSignal
  const changes: RTCIceServer[][] = []
  const pending = new Promise<TurnLease>((resolve) => {
    complete = resolve
  })
  const client = new TurnClient(
    async (input) => {
      if (signal) return lease
      signal = input
      return pending
    },
    (servers) => changes.push(servers),
    () => {},
  )
  const first = client.ensure()
  await Promise.resolve()
  client.reset()
  expect(signal.aborted).toBe(true)
  await client.ensure()
  complete({ iceServers: [{ ...relay, credential: 'stale' }], expiresIn: 200 })
  await first
  expect(changes).toEqual([[], iceServers])
  client.reset()
  const another = client.ensure()
  client.reset()
  await another
  expect(client.status).toBe('未取得')
})

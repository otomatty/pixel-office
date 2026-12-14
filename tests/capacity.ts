// Run with "bun tests/capacity.ts". Own the server so no persistent office gets test users.
import assert from 'node:assert/strict'
import { seats } from '../src/seats'
import type { ClientEvent, ServerEvent, Session } from '../src/types'

const host = '127.0.0.1:5186'
const origin = 'http://' + host
const server = Bun.spawn(
  [
    './node_modules/.bin/vp',
    'dev',
    '--host',
    '127.0.0.1',
    '--port',
    '5186',
    '--strictPort',
    '--bypass-lock',
  ],
  {
    cwd: import.meta.dir + '/..',
    env: {
      ...process.env,
      NO_COLOR: '1',
      PIXEL_EPHEMERAL: '1',
      CLOUDFLARE_CF_FETCH_ENABLED: 'false',
    },
    stdout: 'pipe',
    stderr: 'inherit',
  },
)

async function waitFor(check: () => boolean, label: string) {
  const until = Date.now() + 15_000
  while (!check()) {
    assert.equal(
      server.exitCode,
      null,
      'Local dev server exited unexpectedly. Last step was ' + label,
    )
    assert(Date.now() < until, 'Timeout waiting for ' + label)
    await Bun.sleep(20)
  }
}

// The browser DOM declarations omit Bun's WebSocket headers option.
const Client = WebSocket as typeof WebSocket &
  (new (url: string, options: Bun.WebSocketOptions) => WebSocket)
const sockets: WebSocket[] = []
async function connect() {
  const res = await fetch(origin + '/api/session', {
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  })
  assert.equal(res.status, 200)
  const { user, demo }: Session = await res.json()
  assert(demo && user && user.email.endsWith('@demo.invalid'), 'Expected a generated demo account')
  const cookie = res.headers
    .getSetCookie()
    .map((header) => header.split(';')[0])
    .join('; ')
  const socket = new Client('ws://' + host + '/api/ws', { headers: { cookie, origin } })
  sockets.push(socket)
  const events: ServerEvent[] = []
  socket.onmessage = ({ data }) => events.push(JSON.parse(data))
  const send = (event: ClientEvent) => socket.send(JSON.stringify(event))
  return { id: user.id, socket, events, send }
}

// Only contact this process after it has acquired the port itself.
let startup = ''
const decoder = new TextDecoder()
const output = server.stdout.pipeTo(
  new WritableStream({
    write(chunk) {
      startup += decoder.decode(chunk)
    },
  }),
)
try {
  await waitFor(() => startup.includes(host), 'an isolated local Vite server')
  const clients: Awaited<ReturnType<typeof connect>>[] = []
  for (let index = 0; index < 50; index++) {
    const client = await connect()
    await waitFor(() => client.events.length > 0, 'initial roster of client ' + (index + 1))
    const first = client.events[0]
    assert(first.type === 'init')
    assert.equal(first.players.length, index + 1)
    assert(first.players.some((p) => p.id === client.id))
    clients.push(client)
  }
  assert.equal(new Set(clients.map((client) => client.id)).size, 50)

  const overflow = await connect()
  await waitFor(() => overflow.socket.readyState === WebSocket.CLOSED, '51st client to be refused')
  assert(overflow.events.some((event) => event.type === 'disconnect' && event.code === 4003))
  assert(!overflow.events.some((event) => event.type === 'init'))

  for (const index of [0, 24, 49]) {
    const sender = clients[index]
    const z = 0.5 - index / 20
    sender.send({ type: 'update', patch: { x: 0, z } })
    await waitFor(
      () =>
        clients.every(
          (peer) =>
            peer === sender ||
            peer.events.some(
              (event) =>
                event.type === 'update' &&
                event.id === sender.id &&
                event.patch.x === 0 &&
                event.patch.z === z,
            ),
        ),
      'position to reach all 49 peers',
    )
  }
  // Simulate duplicate position reports from all 50 clients. The subsequent
  // direction change is an ordered barrier for each sender, without sleeps.
  for (const client of clients) {
    for (let i = 0; i < 5; i++) client.send({ type: 'update', patch: { x: 0, z: 0.75 } })
    client.send({ type: 'update', patch: { dir: 2 } })
    client.send({ type: 'ping' })
  }
  await waitFor(
    () =>
      clients.every(
        ({ events }) =>
          events.some((e) => e.type === 'pong') &&
          events.filter((e) => e.type === 'update' && e.patch.dir === 2).length === 49,
      ),
    'heartbeat and direction changes from 49 peers',
  )
  let deliveries = 0
  for (const { id, events } of clients) {
    const positions = events.filter((e) => e.type === 'update' && e.patch.z === 0.75)
    deliveries += positions.length
    const senders = new Set(positions.map((e) => e.type === 'update' && e.id))
    assert.equal(senders.size, 49)
    assert(!senders.has(id))
  }
  console.log('50 movers × 5 identical position reports:', deliveries, 'position deliveries')
  assert.equal(deliveries, 50 * 49)

  const body = 'ローカルの同時接続テスト'
  const chat = { type: 'chat', id: crypto.randomUUID(), body } as const
  clients[49].send(chat)
  await waitFor(
    () =>
      clients.every((peer) =>
        peer.events.some(
          (event) =>
            event.type === 'chat' &&
            event.message.from === clients[49].id &&
            event.message.body === body,
        ),
      ),
    'chat to reach all 50 clients',
  )
  clients[49].send(chat)
  await waitFor(
    () => clients[49].events.filter((e) => e.type === 'chat').length === 2,
    'chat retry acknowledged',
  )
  // Request the only screen slot concurrently. This checks arbitration,
  // not media traffic or the ability of a computer to encode 49 streams.
  for (const client of clients) client.send({ type: 'share', request: 1, active: true })
  await waitFor(
    () => clients.every((c) => c.events.some((e) => e.type === 'share')),
    'all share decisions',
  )
  const presenters = clients.filter((c) => c.events.some((e) => e.type === 'share' && e.accepted))
  assert.equal(presenters.length, 1)
  const [presenter] = presenters
  presenter.send({ type: 'share', request: 2, active: false })
  await waitFor(
    () =>
      clients.every(
        (c) =>
          c === presenter ||
          c.events.some(
            (e) => e.type === 'update' && e.id === presenter.id && e.patch.share === false,
          ),
      ),
    'screen release to all peers',
  )
  for (const client of clients.slice(0, 49))
    assert.equal(client.events.filter((e) => e.type === 'chat').length, 1)
  // Send all requests before waiting for any responses. The room must
  // choose a single owner even when all fifty browsers pick the same chair.
  const claim = (index: number, seat: (typeof seats)[number], request: number) => {
    clients[index].send({ type: 'update', patch: seat.exit })
    clients[index].send({ type: 'sit', seat: seat.id, request })
  }
  const chosen = seats[0]
  for (let i = 0; i < clients.length; i++) claim(i, chosen, 1)
  await waitFor(
    () => clients.every((c) => c.events.some((e) => e.type === 'sit' && e.request === 1)),
    'all seat decisions',
  )
  const owners = clients.filter((c) => c.events.some((e) => e.type === 'sit' && e.accepted))
  assert.equal(owners.length, 1)
  const [owner] = owners
  owner.send({ type: 'update', patch: chosen.exit })
  await waitFor(
    () =>
      clients.every(
        (c) =>
          c === owner ||
          c.events.some((e) => e.type === 'update' && e.id === owner.id && e.patch.seat === null),
      ),
    'seat release to reach the other 49 clients',
  )
  for (const [i, seat] of seats.entries()) claim(i, seat, 2)
  await waitFor(
    () =>
      clients
        .slice(0, seats.length)
        .every((c) => c.events.some((e) => e.type === 'sit' && e.request === 2 && e.accepted)),
    'all seats to be occupied',
  )
  assert(clients.every((peer) => peer.socket.readyState === WebSocket.OPEN))
  console.log(
    '50 connected, 51st rejected (4003), 3 × 49 position deliveries, 50 chat deliveries without duplicate broadcasts, one screen presenter, one winner for a contested seat and 45 seats filled.',
  )
} finally {
  for (const socket of sockets) socket.close()
  server.kill()
  await server.exited
  await output
}

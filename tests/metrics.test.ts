import { expect, test } from 'bun:test'
import { FrameMeter, RtcMeter, SocketMeter } from '../src/metrics'

test('描画回数と CPU 時間を実際の計測間隔で集計し、静止中は待機と区別する', () => {
  const meter = new FrameMeter()
  const frame = { ms: 4, calls: 97, triangles: 12000, width: 1024, height: 600 }
  expect(meter.read(1000)).toEqual({ sample: undefined, last: undefined })
  meter.record(frame)
  meter.record({ ...frame, ms: 12 })
  expect(meter.read(500)).toEqual({ sample: { fps: 4, ms: 8 }, last: { ...frame, ms: 12 } })
  expect(meter.read(1000).sample).toBeUndefined()
  meter.record(frame)
  expect(meter.read(0).sample).toBeUndefined()
  meter.record(frame)
  expect(meter.read(2000).sample).toEqual({ fps: 0.5, ms: 4 })
})

test('WebSocket は日本語・絵文字を UTF-8 のバイト数で方向別に数えて区間ごとにリセットする', () => {
  const meter = new SocketMeter()
  meter.record('send', 'あ')
  meter.record('send', '📎')
  meter.record('receive', 'ab')
  expect(meter.read(500)).toEqual({ sent: 14, received: 4 })
  expect(meter.read(0)).toBeUndefined()
  expect(meter.read(1000)).toEqual({ sent: 0, received: 0 })
})

function link() {
  let stats: RTCStatsReport = new Map()
  const connection = {
    connectionState: 'connected' as RTCPeerConnectionState,
    getStats: async () => stats,
    update(...values: { id: string; type: string; [key: string]: unknown }[]) {
      stats = new Map(values.map((item) => [item.id, item]))
    },
  }
  return connection
}

function inbound(
  timestamp: number,
  bytesReceived: number,
  packetsReceived: number,
  packetsLost: number,
) {
  return { id: 'in', type: 'inbound-rtp', timestamp, bytesReceived, packetsReceived, packetsLost }
}
function outbound(timestamp: number, bytesSent: number) {
  return { id: 'out', type: 'outbound-rtp', timestamp, bytesSent }
}

test('接続ごとの RTP 差分を合算し、受信損失はパケット数で重み付けする', async () => {
  const a = link(),
    b = link(),
    meter = new RtcMeter()
  a.update(inbound(200, 50000, 800, 10), outbound(200, 10000))
  b.update(inbound(1000, 25000, 100, 50), outbound(1000, 800))
  expect(await meter.read([a, b])).toEqual({
    connected: 2,
    total: 2,
    sent: undefined,
    received: undefined,
    rtt: undefined,
    loss: undefined,
    failures: 0,
  })
  a.update(inbound(1200, 52000, 889, 11), outbound(1200, 11000))
  b.update(inbound(3000, 27000, 106, 54), outbound(3000, 4800))
  expect(await meter.read([a, b])).toMatchObject({ sent: 24, received: 24, loss: 5 })
  // Replacing a connection may reuse an SSRC and report ID.
  const c = link()
  c.update(inbound(4000, 800000, 2000, 90))
  expect((await meter.read([c])).received).toBeUndefined()
})

test('同じ時刻やリセット直後の値を速度にせず、遅着したパケットで負の損失率を出さない', async () => {
  const a = link(),
    meter = new RtcMeter()
  a.update(inbound(1000, 5000, 30, 3))
  await meter.read([a])
  for (const sample of [inbound(1000, 6000, 31, 3), inbound(2000, 10, 1, 1)]) {
    a.update(sample)
    expect(await meter.read([a])).toMatchObject({ received: undefined, loss: undefined })
  }
  a.update(inbound(3000, 10, 1, 1))
  expect(await meter.read([a])).toMatchObject({ received: 0, loss: undefined })
  a.update(inbound(5000, 210, 5, 0))
  expect(await meter.read([a])).toMatchObject({ received: 0.8, loss: 0 })
  a.update()
  await meter.read([a])
  a.update(inbound(6000, 5000, 10, 1))
  expect((await meter.read([a])).received).toBeUndefined()
})

test('現在選択された ICE 経路を優先し、取得できる相手のうち最大の RTT をミリ秒で返す', async () => {
  const a = link(),
    b = link(),
    meter = new RtcMeter()
  const pair = {
    type: 'candidate-pair',
    nominated: true,
    state: 'succeeded',
    currentRoundTripTime: 0.045,
  }
  a.update(
    { ...pair, id: 'old', currentRoundTripTime: 0.8 },
    { ...pair, id: 'used' },
    { id: 'transport', type: 'transport', selectedCandidatePairId: 'used' },
    { id: 'media', type: 'remote-inbound-rtp', roundTripTime: 0.5 },
  )
  expect((await meter.read([a])).rtt).toBe(45)
  b.update({ id: 'media', type: 'remote-inbound-rtp', roundTripTime: 0.12 })
  expect((await meter.read([a, b])).rtt).toBe(120)
  b.update({ ...pair, id: 'ICE', currentRoundTripTime: 0.06 })
  expect((await meter.read([b])).rtt).toBe(60)
  b.update({ ...pair, id: 'ICE', state: 'failed' })
  expect((await meter.read([b])).rtt).toBeUndefined()
})

test('未接続の相手は計測せず、統計取得に失敗した相手がいても他の接続を集計する', async () => {
  const a = link(),
    b = link(),
    c = link(),
    meter = new RtcMeter()
  a.connectionState = 'connecting'
  let requests = 0
  a.getStats = b.getStats = async () => {
    requests++
    throw Error('private message')
  }
  c.update({ type: 'remote-inbound-rtp', id: 'id', roundTripTime: 0 })
  expect(await meter.read([a, b, c])).toMatchObject({ connected: 2, total: 3, failures: 1, rtt: 0 })
  expect(requests).toBe(1)
})

test('統計が欠落した相手や異常なカウンターを他の相手の通信量と混ぜない', async () => {
  for (const invalid of [undefined, Number.NaN, Infinity, -1]) {
    const good = link(),
      bad = link(),
      meter = new RtcMeter()
    const unreported = {
      ...inbound(0, 20, 10, 1),
      bytesReceived: invalid,
      packetsReceived: invalid,
    }
    const pair = {
      type: 'candidate-pair',
      id: 'pair',
      nominated: true,
      state: 'succeeded',
      currentRoundTripTime: invalid,
    }
    const remote = { type: 'remote-inbound-rtp', id: 'remote', roundTripTime: invalid }
    const transport = { id: 'transport', type: 'transport', bytesSent: 1000, timestamp: 0 }
    good.update(inbound(0, 0, 0, 0), transport)
    bad.update(unreported)
    await meter.read([good, bad])
    good.update(inbound(1000, 1000, 9, 1), { ...transport, bytesSent: 5000, timestamp: 1000 })
    bad.update(inbound(1000, 1000, 120, 80), pair, remote)
    expect(await meter.read([good, bad])).toMatchObject({
      sent: undefined,
      received: 8,
      loss: 10,
      rtt: undefined,
    })
    bad.update({ ...unreported, timestamp: 2000 }, pair, remote)
    expect(await meter.read([bad])).toMatchObject({
      received: undefined,
      loss: undefined,
      rtt: undefined,
    })
  }
})

test('受信ゼロで全パケットが失われた区間は100%、統計欠落や受信数リセットは測定不能', async () => {
  const a = link(),
    meter = new RtcMeter()
  a.update(inbound(1000, 10, 1, 0))
  await meter.read([a])
  a.update(inbound(2000, 10, 1, 3))
  expect((await meter.read([a])).loss).toBe(100)
  a.update(inbound(3000, 20, 0, 6))
  expect((await meter.read([a])).loss).toBeUndefined()
  a.update({ ...inbound(4000, 30, 8, 10), packetsLost: undefined })
  expect((await meter.read([a])).loss).toBeUndefined()
  a.update(inbound(5000, 40, 10, 10))
  expect((await meter.read([a])).loss).toBeUndefined()
})

test('経路選択の情報が不足しても使用中の経路だけを採用し、リモート受信統計へ切り替えられる', async () => {
  const a = link(),
    meter = new RtcMeter()
  const transport = { id: 'transport', type: 'transport' }
  const pair = {
    id: 'pair',
    type: 'candidate-pair',
    state: 'succeeded',
    nominated: true,
    currentRoundTripTime: 0.12,
  }
  a.update(
    transport,
    pair,
    { ...pair, id: 'old', nominated: false, currentRoundTripTime: 2 },
    // Only a transport report can select an ICE path.
    { id: 'other', type: 'vendor-extension', selectedCandidatePairId: 'old' },
  )
  expect((await meter.read([a])).rtt).toBe(120)
  a.update(
    { ...pair, currentRoundTripTime: undefined },
    { id: 'fallback', type: 'remote-inbound-rtp', roundTripTime: 0.03 },
  )
  expect((await meter.read([a])).rtt).toBe(30)
  a.update(
    { ...pair, currentRoundTripTime: 0 },
    { id: 'fallback', type: 'remote-inbound-rtp', roundTripTime: 0.03 },
  )
  expect((await meter.read([a])).rtt).toBe(0)
})

test('getStats の応答前に切断された接続の古い統計は表示しない', async () => {
  const a = link(),
    meter = new RtcMeter()
  a.update({ id: 'remote', type: 'remote-inbound-rtp', roundTripTime: 0.3 })
  const result = meter.read([a])
  a.connectionState = 'closed'
  expect(await result).toMatchObject({ connected: 0, rtt: undefined, failures: 0 })
})

test('重複受信で累積損失数が負になっても区間ごとの差分を計算する', async () => {
  const a = link(),
    meter = new RtcMeter()
  a.update(inbound(0, 0, 0, 0))
  await meter.read([a])
  a.update(inbound(1000, 1800, 11, -1))
  expect((await meter.read([a])).loss).toBe(0)
  a.update(inbound(2000, 2800, 20, 0))
  expect((await meter.read([a])).loss).toBe(10)
  let time = 2000
  for (const invalid of [Number.NaN, Infinity]) {
    time += 1000
    a.update(inbound(time, time, time / 100, invalid))
    expect((await meter.read([a])).loss).toBeUndefined()
    time += 1000
    a.update(inbound(time, time, time / 100, 3))
    expect((await meter.read([a])).loss).toBeUndefined()
  }
})

test('切断や統計取得の失敗をまたぐ区間は、影響を受けた相手の差分だけを破棄する', async () => {
  for (const gap of ['disconnected', 'failure', 'absent']) {
    const a = link(),
      b = link(),
      meter = new RtcMeter()
    const stats = a.getStats
    a.update(inbound(0, 0, 0, 0), outbound(0, 0))
    b.update(inbound(0, 0, 0, 0))
    await meter.read([a, b])
    if (gap === 'disconnected') a.connectionState = 'disconnected'
    if (gap === 'failure') a.getStats = () => Promise.reject(new Error('stats'))
    b.update(inbound(1000, 1000, 10, 0))
    const partial = await meter.read(gap === 'absent' ? [b] : [a, b])
    expect(partial).toMatchObject({ received: 8, failures: gap === 'failure' ? 1 : 0 })
    a.connectionState = 'connected'
    a.getStats = stats
    a.update(inbound(2000, 11000, 42, 60), outbound(2000, 400))
    b.update(inbound(2000, 2000, 19, 1))
    expect(await meter.read([a, b])).toMatchObject({ sent: undefined, received: 8, loss: 10 })
    a.update(inbound(3000, 13000, 61, 61), outbound(3000, 500))
    expect(await meter.read([a])).toMatchObject({ sent: 0.8, received: 16, loss: 5 })
  }
})

test('統計取得中に切断された相手の取得失敗をエラーに数えない', async () => {
  const a = link(),
    meter = new RtcMeter()
  a.getStats = () => Promise.reject(new Error('closed'))
  const sample = meter.read([a])
  a.connectionState = 'closed'
  expect(await sample).toMatchObject({ connected: 0, failures: 0 })
})

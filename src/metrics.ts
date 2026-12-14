// Numeric samples only. Never retain a StatsReport, candidate address, SDP,
// chat text or player identity in diagnostics.
export type FrameSample = {
  ms: number
  calls: number
  triangles: number
  width: number
  height: number
}

export class FrameMeter {
  private count = 0
  private total = 0
  private last?: FrameSample

  record = (frame: FrameSample) => {
    this.last = frame
    this.count++
    this.total += frame.ms
  }

  read(elapsedMs: number) {
    const sample =
      this.count && elapsedMs > 0
        ? {
            fps: (this.count * 1000) / elapsedMs,
            ms: this.total / this.count,
          }
        : undefined
    this.count = this.total = 0
    return { sample, last: this.last }
  }
}

export class SocketMeter {
  private encoder = new TextEncoder()
  private sent = 0
  private received = 0

  record = (direction: 'send' | 'receive', payload: string) => {
    const bytes = this.encoder.encode(payload).byteLength
    if (direction === 'send') this.sent += bytes
    else this.received += bytes
  }

  read(elapsedMs: number) {
    const sample =
      elapsedMs > 0
        ? {
            sent: (this.sent * 1000) / elapsedMs,
            received: (this.received * 1000) / elapsedMs,
          }
        : undefined
    this.sent = this.received = 0
    return sample
  }
}

type Counter = { timestamp: number; bytes?: number; received?: number; lost?: number }
type Stat = RTCStats & {
  bytesSent?: number
  bytesReceived?: number
  packetsReceived?: number
  packetsLost?: number
  selectedCandidatePairId?: string
  state?: string
  nominated?: boolean
  currentRoundTripTime?: number
  roundTripTime?: number
}

type Link = Pick<RTCPeerConnection, 'getStats' | 'connectionState'>

function valid(n: number | undefined): n is number {
  return n !== undefined && Number.isFinite(n) && n >= 0
}

function delta(next: number | undefined, previous: number | undefined) {
  if (valid(next) && valid(previous) && next >= previous) return next - previous
}

type Totals = {
  sent?: number
  received?: number
  rtt?: number
  delivered: number
  lost: number
}

function addStream(stat: Stat, previous: Counter | undefined, totals: Totals): Counter {
  const inbound = stat.type === 'inbound-rtp'
  const { timestamp, packetsReceived: received, packetsLost: lost } = stat
  const bytes = inbound ? stat.bytesReceived : stat.bytesSent
  const counter = { timestamp, bytes, received, lost }
  const elapsed = delta(timestamp, previous?.timestamp)
  if (!previous || !elapsed) return counter

  // Bytes × 8 / milliseconds gives decimal kbit/s. Never count a
  // stream's lifetime total on first sight or after a counter reset.
  const transferred = delta(bytes, previous.bytes)
  if (transferred !== undefined) {
    const key = inbound ? 'received' : 'sent'
    totals[key] = (totals[key] ?? 0) + (transferred * 8) / elapsed
  }
  const delivered = delta(received, previous.received)
  if (inbound && delivered !== undefined && valid(lost) && valid(previous.lost)) {
    totals.delivered += delivered
    // Late packets can decrease the cumulative lost counter.
    totals.lost += Math.max(0, lost - previous.lost)
  }
  return counter
}

function addReport(
  report: RTCStatsReport,
  before: Map<string, Counter> | undefined,
  totals: Totals,
) {
  const current = new Map<string, Counter>()
  const selected = new Set<string>()
  report.forEach((stat: Stat) => {
    if (stat.type === 'transport' && stat.selectedCandidatePairId)
      selected.add(stat.selectedCandidatePairId)
  })
  let pairRtt: number | undefined, mediaRtt: number | undefined
  report.forEach((stat: Stat) => {
    switch (stat.type) {
      case 'candidate-pair': {
        // A nominated but unused path may still be listed after an ICE restart.
        const active = selected.size
          ? selected.has(stat.id)
          : stat.nominated && stat.state === 'succeeded'
        if (active && valid(stat.currentRoundTripTime))
          pairRtt = Math.max(pairRtt ?? 0, stat.currentRoundTripTime)
        break
      }
      case 'remote-inbound-rtp':
        if (valid(stat.roundTripTime)) mediaRtt = Math.max(mediaRtt ?? 0, stat.roundTripTime)
        break
      case 'inbound-rtp':
      case 'outbound-rtp':
        current.set(stat.id, addStream(stat, before?.get(stat.id), totals))
    }
  })
  const seconds = pairRtt ?? mediaRtt
  if (seconds !== undefined) totals.rtt = Math.max(totals.rtt ?? 0, seconds * 1000)
  return current
}

export class RtcMeter {
  // Report IDs are unique only within a single peer connection.
  private previous = new WeakMap<Link, Map<string, Counter>>()

  async read(links: Link[]) {
    const totals: Totals = { delivered: 0, lost: 0 }
    let failures = 0
    await Promise.all(
      links.map(async (link) => {
        if (link.connectionState !== 'connected') return
        try {
          const report = await link.getStats()
          if (link.connectionState !== 'connected') return
          this.previous.set(link, addReport(report, this.previous.get(link), totals))
        } catch {
          failures++
        }
      }),
    )
    const { sent, received, rtt, delivered, lost } = totals
    const packets = delivered + lost
    return {
      connected: links.filter((link) => link.connectionState === 'connected').length,
      total: links.length,
      sent,
      received,
      rtt,
      loss: packets > 0 ? (lost * 100) / packets : undefined,
      failures,
    }
  }
}

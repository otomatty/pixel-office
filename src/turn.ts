import type { TurnLease } from './types'

export type RequestTurn = (signal: AbortSignal) => Promise<TurnLease>

// One in-memory lease per office visit, shared by all current and future peers.
// The existing media activity timer calls ensure only while there is demand.
export class TurnClient {
  private pending?: Promise<void>
  private controller?: AbortController
  private servers?: RTCIceServer[]
  private expiresAt = 0
  private nextAttempt = 0
  private failed = false

  constructor(
    private request: RequestTurn,
    private change: (servers: RTCIceServer[]) => void,
    private warn: () => void,
  ) {}

  get remaining() {
    return Math.max(0, Math.floor((this.expiresAt - Date.now()) / 1000))
  }

  get status() {
    if (this.pending) return '取得中'
    if (this.failed) return this.remaining ? '更新待ち' : '取得失敗'
    return this.remaining ? '残り約' + Math.ceil(this.remaining / 60) + '分' : '未取得'
  }

  ensure() {
    const now = Date.now()
    if (this.servers && now >= this.expiresAt) {
      this.servers = undefined
      this.change([])
    }
    if (this.pending) return this.pending
    if (now < this.nextAttempt) return
    const controller = new AbortController()
    this.controller = controller
    this.pending = Promise.resolve().then(() => this.load(controller, now))
    return this.pending
  }

  private async load(controller: AbortController, start: number) {
    if (this.controller !== controller) return
    const timeout = setTimeout(() => controller.abort(), 8000)
    try {
      const lease = await this.request(controller.signal)
      if (this.controller !== controller) return
      const expiresAt = start + lease.expiresIn * 1000
      if (
        controller.signal.aborted ||
        !Number.isFinite(expiresAt) ||
        expiresAt <= Date.now() ||
        !lease.iceServers?.some((s) => s.credential && s.username)
      )
        throw Error('Invalid TURN lease')
      this.servers = lease.iceServers
      this.expiresAt = expiresAt
      // Refresh ten minutes early, or after 80% for a shorter remaining lifetime.
      this.nextAttempt = expiresAt - Math.min(600_000, (expiresAt - start) / 5)
      this.failed = false
      this.change(lease.iceServers)
    } catch {
      if (this.controller !== controller) return
      // Keep the previous lease until expiry. Never let an outage block direct calls.
      this.nextAttempt = Date.now() + 30_000
      if (!this.failed) this.warn()
      this.failed = true
    } finally {
      clearTimeout(timeout)
      if (this.controller === controller) {
        this.pending = undefined
        this.controller = undefined
      }
    }
  }

  async forTest() {
    await this.ensure()
    return this.remaining ? this.servers : undefined
  }

  reset() {
    this.controller?.abort()
    this.controller = this.pending = this.servers = undefined
    this.nextAttempt = this.expiresAt = 0
    this.failed = false
    this.change([])
  }
}

import type { SocketMeter } from './metrics'
import type { ClientEvent, ServerEvent } from './types'

/** A new socket always starts with a fresh roster. Never replay old media signals. */
export class OfficeSocket {
  private traffic?: SocketMeter['record']
  private ws?: WebSocket
  private backoff = 500
  private timeout = 0
  private waitingSince?: number
  private heartbeat = 0
  private closed = false
  connected = false
  constructor(
    private account: string,
    private receive: (event: ServerEvent) => void,
    private lost: (code: number) => void,
  ) {
    window.addEventListener('online', this.check)
    document.addEventListener('visibilitychange', this.check)
    this.heartbeat = window.setInterval(this.check, 20000)
    this.connect()
  }
  observeTraffic(record?: SocketMeter['record']) {
    this.traffic = record
  }
  send(event: ClientEvent) {
    if (!this.connected || this.ws?.readyState !== WebSocket.OPEN) return false
    const payload = JSON.stringify(event)
    this.ws.send(payload)
    this.traffic?.('send', payload)
    return true
  }
  private check = () => {
    if (this.closed) return
    if (!this.ws) return this.connect()
    // Browsers can throttle background timers to a minute or more. A quiet
    // office is not a timeout. Only time a handshake or an unanswered ping.
    if (this.waitingSince !== undefined) {
      if (Date.now() - this.waitingSince > 35000) {
        const stale = this.ws
        this.dropped(stale, 1006)
        stale.close()
      }
      return
    }
    if (this.send({ type: 'ping' })) this.waitingSince = Date.now()
  }
  private connect = () => {
    clearTimeout(this.timeout)
    if (this.closed || this.ws) return
    const url = new URL('/api/ws', location.href)
    url.searchParams.set('account', this.account)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = (this.ws = new WebSocket(url))
    this.waitingSince = Date.now()
    ws.onmessage = ({ data }) => {
      if (this.closed || this.ws !== ws) return
      this.traffic?.('receive', data)
      const event: ServerEvent = JSON.parse(data)
      // Incoming updates only prove that the server can still reach us.
      if (event.type === (this.connected ? 'pong' : 'init')) this.waitingSince = undefined
      if (event.type === 'disconnect') {
        this.dispose()
        this.lost(event.code)
        return
      }
      if (event.type === 'init') {
        this.backoff = 500
        this.connected = true
      }
      this.receive(event)
    }
    ws.onclose = ({ code }) => this.dropped(ws, code)
  }
  private dropped(ws: WebSocket, code: number) {
    if (this.closed || this.ws !== ws) return
    this.connected = false
    this.ws = undefined
    this.lost(code)
    if (this.closed) return
    this.timeout = window.setTimeout(this.connect, this.backoff)
    this.backoff = Math.min(15000, this.backoff * 2)
  }
  dispose() {
    this.traffic = undefined
    this.closed = true
    this.connected = false
    this.ws?.close(1000)
    clearTimeout(this.timeout)
    clearInterval(this.heartbeat)
    window.removeEventListener('online', this.check)
    document.removeEventListener('visibilitychange', this.check)
  }
}

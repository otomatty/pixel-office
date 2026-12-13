import type { ClientEvent, ServerEvent } from './types'

/** A new socket always starts with a fresh roster. Never replay old media signals. */
export class OfficeSocket {
  private ws?: WebSocket
  private backoff = 500
  private timeout = 0
  private lastSeen = 0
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
  send(event: ClientEvent) {
    if (!this.connected || this.ws?.readyState !== WebSocket.OPEN) return false
    this.ws.send(JSON.stringify(event))
    return true
  }
  private check = () => {
    if (this.closed) return
    if (!this.ws) this.connect()
    else if (Date.now() - this.lastSeen > 55000) this.ws.close()
    else this.send({ type: 'ping' })
  }
  private connect = () => {
    clearTimeout(this.timeout)
    if (this.closed || this.ws) return
    const url = new URL('/api/ws', location.href)
    url.searchParams.set('account', this.account)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = (this.ws = new WebSocket(url))
    this.lastSeen = Date.now()
    ws.onmessage = ({ data }) => {
      if (this.closed) return
      this.lastSeen = Date.now()
      const event: ServerEvent = JSON.parse(data)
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
    ws.onclose = ({ code }) => {
      if (this.closed) return
      this.connected = false
      this.ws = undefined
      this.lost(code)
      if (this.closed) return
      this.timeout = window.setTimeout(this.connect, this.backoff)
      this.backoff = Math.min(15000, this.backoff * 2)
    }
  }
  dispose() {
    this.closed = true
    this.connected = false
    this.ws?.close(1000)
    clearTimeout(this.timeout)
    clearInterval(this.heartbeat)
    window.removeEventListener('online', this.check)
    document.removeEventListener('visibilitychange', this.check)
  }
}

import { Activity, ChevronDown, ChevronUp, X } from 'lucide'
import './diagnostics.css'
import { FrameMeter, RtcMeter, SocketMeter } from './metrics'
import { $, action, icon, ui } from './ui'
import type { OfficeMedia } from './media'
import type { OfficeSocket } from './socket'
import type { OfficeView } from './view'

const problems = {
  runtime: 'スクリプト',
  rejection: '非同期処理',
  graphics: 'WebGL',
  media: '通話・機器',
  stats: '通話統計',
  socket: '接続断',
  server: 'サーバー応答',
}

function row(name: string, label: string) {
  return '<dt>' + label + '</dt><dd data-stat="' + name + '">—</dd>'
}

function rate(value: number | undefined, unit: string) {
  if (value === undefined) return '—'
  return value.toLocaleString('ja-JP', { maximumFractionDigits: 1 }) + ' ' + unit
}

// This module and its style sheet load only after the user opts in. Keep the
// panel outside the modal drawer so movement and calls remain usable.
export class Diagnostics {
  private root = document.createElement('aside')
  private stopSampling?: () => void
  private count = 0

  constructor(
    private view: OfficeView,
    private media: OfficeMedia,
    private socket: OfficeSocket,
  ) {
    this.root.id = 'diagnostics'
    this.root.className = 'surface'
    this.root.setAttribute('aria-label', 'パフォーマンス診断')
    this.root.innerHTML = `
      <header>${icon(Activity, 18)}<strong>パフォーマンス診断</strong>
        <span data-stat="summary">計測中</span>
        <button type="button" class="bare" aria-expanded="true" aria-controls="diagnostic-details"></button>
        ${action('end-diagnostics', '診断を終了', icon(X, 18), 'bare')}
      </header>
      <section id="diagnostic-details">
        <h3>描画</h3>
        <dl>
          ${row('fps', 'FPS')}${row('duration', 'CPU 時間 / 枚')}
          ${row('resolution', '描画解像度')}${row('draws', '描画命令 / 枚')}${row('triangles', '三角形 / 枚')}
        </dl>
        <h3>WebRTC <span data-stat="links"></span></h3>
        <dl>
          ${row('rtc-up', '送信')}${row('rtc-down', '受信')}
          ${row('rtt', '最大往復時間')}${row('loss', '受信パケットロス')}
        </dl>
        <h3>WebSocket <span data-stat="state"></span></h3>
        <dl>${row('ws-up', '送信')}${row('ws-down', '受信')}</dl>
        <h3>エラー <span data-stat="errors">0 件</span></h3>
        <ol></ol>
        <p>このタブだけで計測します。閉じると記録は消えます。</p>
      </section>`
    const details = $('section', this.root)
    const toggle = $('button[aria-controls]', this.root)
    const compact = (collapsed: boolean) => {
      details.hidden = collapsed
      toggle.setAttribute('aria-expanded', String(!collapsed))
      toggle.title = collapsed ? '診断を展開' : '診断を折りたたむ'
      toggle.setAttribute('aria-label', toggle.title)
      toggle.innerHTML = icon(collapsed ? ChevronDown : ChevronUp, 18)
    }
    compact(false)
    toggle.onclick = () => compact(!details.hidden)
    ui.append(this.root)
    document.addEventListener('visibilitychange', this.visibility)
    this.visibility()
  }

  private show(name: string, text: string) {
    const field = $('[data-stat="' + name + '"]', this.root)
    if (field.textContent !== text) field.textContent = text
  }

  error(type: keyof typeof problems) {
    if (!this.stopSampling) return
    this.show('errors', ++this.count + ' 件')
    const list = $('ol', this.root)
    const item = document.createElement('li')
    item.textContent =
      new Date().toLocaleTimeString('ja-JP', { hour12: false }) + '　' + problems[type]
    list.prepend(item)
    if (list.childElementCount > 3) list.lastElementChild?.remove()
  }

  private visibility = () => {
    this.stopSampling?.()
    this.stopSampling = undefined
    if (document.hidden) return

    const controller = new AbortController()
    const { signal } = controller
    const frames = new FrameMeter()
    const traffic = new SocketMeter()
    const rtc = new RtcMeter()
    this.view.observeFrames(frames.record)
    this.socket.observeTraffic(traffic.record)
    window.addEventListener('error', () => this.error('runtime'), { signal })
    window.addEventListener('unhandledrejection', () => this.error('rejection'), { signal })
    document.addEventListener('webglcontextlost', () => this.error('graphics'), {
      signal,
      capture: true,
    })

    let busy = false
    let rtt: number | undefined
    const sampleRtc = async () => {
      if (busy) return
      busy = true
      try {
        const result = await rtc.read(this.media.statsSources())
        if (signal.aborted) return
        this.show('links', result.connected + ' / ' + result.total + ' 接続')
        this.show('rtc-up', rate(result.sent, 'kbit/s'))
        this.show('rtc-down', rate(result.received, 'kbit/s'))
        rtt = result.rtt
        this.show('rtt', rate(rtt, 'ms'))
        this.show('loss', rate(result.loss, '%'))
        if (result.failures) this.error('stats')
      } catch {
        if (!signal.aborted) this.error('stats')
      } finally {
        busy = false
      }
    }
    let since = performance.now()
    let ticks = 0
    const timer = window.setInterval(() => {
      const now = performance.now()
      const elapsed = now - since
      since = now
      const { sample, last } = frames.read(elapsed)
      const fps = sample ? sample.fps.toFixed(1) : '待機中'
      this.show('fps', fps)
      this.show(
        'summary',
        (sample ? fps + ' FPS' : fps) + (rtt === undefined ? '' : ' ・ ' + rate(rtt, 'ms')),
      )
      this.show('duration', rate(sample?.ms, 'ms'))
      this.show('resolution', last ? last.width + ' × ' + last.height : '—')
      this.show('draws', last ? last.calls.toLocaleString('ja-JP') : '—')
      this.show('triangles', last ? last.triangles.toLocaleString('ja-JP') : '—')
      const bytes = traffic.read(elapsed)
      this.show('state', this.socket.connected ? '接続済み' : '接続中')
      this.show('ws-up', rate(bytes?.sent, 'B/s'))
      this.show('ws-down', rate(bytes?.received, 'B/s'))
      if (++ticks % 2 === 0) void sampleRtc()
    }, 1000)
    this.stopSampling = () => {
      clearInterval(timer)
      this.view.observeFrames()
      this.socket.observeTraffic()
      controller.abort()
    }
    void sampleRtc()
  }

  dispose() {
    document.removeEventListener('visibilitychange', this.visibility)
    this.stopSampling?.()
    this.stopSampling = undefined
    this.root.remove()
  }
}

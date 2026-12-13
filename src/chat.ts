import { Send } from 'lucide'
import type { Chat, ClientEvent } from './types'
import { $, action, escape, icon, openPanel, tip } from './ui'

type Pending = { body: string; timer?: number }

const date = new Intl.DateTimeFormat('ja-JP', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

// Keep drafts and unconfirmed messages in this office visit only. No private
// message bodies are written to browser storage or replayed automatically.
export class OfficeChat {
  private messages: Chat[] = []
  private pending = new Map<string, Pending>()
  private draft = ''
  private unread = 0

  constructor(
    private self: string,
    private transmit: (event: ClientEvent) => boolean,
  ) {}

  open() {
    openPanel(
      'chat',
      'チャット',
      '<div class="chat-note">フロア全員・30日間保存・直近100件</div><div id="messages" role="log"></div><form id="compose"><input required maxlength="500" autocomplete="off" placeholder="メッセージを入力" aria-label="メッセージを入力"><button class="btn primary" aria-label="送信">' +
        icon(Send, 19) +
        '</button></form>',
    )
    this.unread = 0
    this.render(true)
    const input = $<HTMLInputElement>('#compose input')
    input.value = this.draft
    input.oninput = () => {
      this.draft = input.value
    }
    input.focus()
    $('#compose').onsubmit = (e) => {
      e.preventDefault()
      const body = input.value.trim()
      if (!body) return
      if (this.pending.size >= 10) return tip('未確認のメッセージを確認してください。')
      if (this.send(crypto.randomUUID(), body)) input.value = this.draft = ''
      input.focus()
    }
  }

  private send(id: string, body: string) {
    if (!this.transmit({ type: 'chat', id, body })) return false
    const timer = window.setTimeout(() => this.failed(id), 10000)
    this.pending.set(id, { body, timer })
    this.render(true)
    return true
  }

  private remove(id: string) {
    clearTimeout(this.pending.get(id)?.timer)
    this.pending.delete(id)
  }

  failed(id: string) {
    const entry = this.pending.get(id)
    if (!entry) return
    clearTimeout(entry.timer)
    entry.timer = undefined
    this.render()
  }

  disconnected() {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
      entry.timer = undefined
    }
    this.render()
  }

  restore(messages: Chat[]) {
    this.messages = messages
    for (const message of messages) if (message.from === this.self) this.remove(message.id)
    this.render()
  }

  receive(message: Chat) {
    if (message.from === this.self) this.remove(message.id)
    if (!this.messages.some((m) => m.id === message.id)) {
      // A retry can acknowledge a post older than the restored history.
      // Keep arrival order for posts with the same server timestamp.
      let index = this.messages.length
      while (index > 0 && this.messages[index - 1].time > message.time) index--
      this.messages.splice(index, 0, message)
      if (this.messages.length > 100) this.messages.shift()
      if (message.from !== this.self && !$('#messages')) this.unread++
    }
    this.render()
  }

  private render(follow = false) {
    const failed = [...this.pending.values()].some((item) => item.timer === undefined)
    const badge = $('#unread')
    badge.hidden = !failed && !this.unread
    badge.textContent = failed ? '!' : String(this.unread)
    badge.title = failed ? '送信を確認できないメッセージがあります' : '未読'
    const log = $('#messages')
    if (!log) return
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 30
    const history = this.messages
      .map(
        (m) =>
          `<article class="${m.from === this.self ? 'mine' : ''}"><b>${escape(m.name)}</b><time>${date.format(m.time)}</time><div>${escape(m.body)}</div></article>`,
      )
      .join('')
    log.innerHTML =
      history || (this.pending.size ? '' : '<p class="empty">まだメッセージはありません</p>')
    for (const [id, { body, timer }] of this.pending) {
      const row = document.createElement('article')
      row.className = 'mine pending'
      row.innerHTML = '<div>' + escape(body) + '</div>'
      if (timer !== undefined) row.append('送信中…')
      else {
        row.insertAdjacentHTML(
          'beforeend',
          '<p>送信を確認できませんでした</p>' +
            action('retry-chat', '再送', '再送', 'btn small') +
            action('dismiss-chat', '表示を消す', '表示を消す', 'btn small'),
        )
        $('[data-action=retry-chat]', row).onclick = () => this.send(id, body)
        $('[data-action=dismiss-chat]', row).onclick = () => {
          this.remove(id)
          this.render()
        }
      }
      log.append(row)
    }
    if (follow || atBottom) log.scrollTop = log.scrollHeight
  }

  dispose() {
    for (const id of this.pending.keys()) this.remove(id)
    this.messages = []
    this.draft = ''
  }
}

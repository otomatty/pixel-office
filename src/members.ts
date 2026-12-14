import { BellRing } from 'lucide'
import type { OfficeMedia } from './media'
import { distance } from './proximity'
import type { Player } from './types'
import { $, action, badge, closePanel, escape, icon, openPanel, panel, portrait, tip } from './ui'

export function openMembers(id?: string) {
  openPanel(
    'members',
    'メンバー',
    `
    <input type="search" id="find-person" placeholder="名前で検索" aria-label="名前で検索">
    <p>通話範囲は「話しかけてOK」の人同士で8 m 未満です。配信対象は距離と在席状況から決まり、実際の受信状況とは異なる場合があります。</p>
    <div id="people"></div><p id="no-match" hidden>該当するメンバーはいません</p>`,
  )
  $('#find-person').oninput = filterMembers
  if (id) panel.dataset.selected = id
  else delete panel.dataset.selected
}
function filterMembers() {
  const query = $<HTMLInputElement>('#find-person').value.trim().toLowerCase()
  let count = 0
  for (const row of document.querySelectorAll<HTMLElement>('#people .person')) {
    row.hidden = !row.dataset.name?.includes(query)
    if (!row.hidden) count++
  }
  $('#no-match').hidden = count > 0
}
export function renderMembers(
  me: Player,
  team: Player[],
  others: ReadonlyMap<string, Player>,
  onKnock: (player: Player) => void,
) {
  const selected = panel.dataset.selected
  const list = $('#people')
  list.replaceChildren()
  for (const p of [...team].sort((a, b) => Number(b.id === selected) - Number(a.id === selected))) {
    const row = document.createElement('div')
    row.dataset.name = p.name.toLowerCase()
    row.className = 'person' + (p.id === selected ? ' chosen' : '')
    row.innerHTML =
      portrait(p.avatar) +
      '<div class="grow">' +
      escape(p.name) +
      (p === me ? '（自分）' : '') +
      badge(p.presence) +
      '</div>'
    if (p !== me) {
      if (others.has(p.id)) {
        const info = document.createElement('small')
        info.className = 'range'
        info.id = 'range-' + p.id
        $('.grow', row).append(info)
      }
      row.insertAdjacentHTML(
        'beforeend',
        action('knock', 'ノック', icon(BellRing, 16) + ' ノック', 'btn small'),
      )
      const knock = $<HTMLButtonElement>('button', row)
      knock.disabled = me.presence !== 'ok' || p.presence !== 'ok'
      knock.onclick = () => {
        onKnock(p)
        closePanel()
      }
    }
    list.append(row)
  }
  filterMembers()
  if (team.length > 1 && !others.size)
    list.insertAdjacentHTML(
      'beforeend',
      '<p>デモメンバーを表示中です。別のブラウザで入室すると、実際のメンバーだけが表示されます。</p>',
    )
}
export function renderAudience(
  me: Player,
  others: ReadonlyMap<string, Player>,
  audience?: OfficeMedia['audience'],
) {
  const button = $('#audience')
  const sending = !!audience
  button.hidden = !sending
  const listing = panel.dataset.page === 'members'
  if (sending) {
    const label = '配信対象 ' + audience.size + '人'
    const span = $('span', button)
    if (span.textContent !== label) span.textContent = label
  }
  if (!listing) return
  for (const player of others.values()) {
    const sent = sending ? audience.get(player.id) : undefined
    const labels = []
    if (sent?.audio) labels.push('音声')
    if (sent?.video) labels.push('カメラ')
    if (sent?.share) labels.push('画面')
    const info = document.getElementById('range-' + player.id)
    if (!info) continue
    const metres = distance(me, player)
    const available = me.presence === 'ok' && player.presence === 'ok'
    const status = labels.length
      ? labels.join('・') + 'の配信対象'
      : !available
        ? '通話停止中'
        : metres >= 8
          ? '通話範囲外'
          : sending
            ? '配信対象外'
            : '通話範囲内'
    const text = (Math.floor(metres * 10) / 10).toFixed(1) + ' m ・ ' + status
    if (info.textContent !== text) info.textContent = text
    info.classList.toggle('receiving', !!labels.length)
  }
}
export function showKnock(p: Player, go: () => void, dismissed: () => void) {
  const text = p.name + ' さんが呼んでいます'
  const title = document.title
  const deadline = Date.now() + 30000
  let notification: Notification | undefined
  if (document.hidden) document.title = 'ノックが届きました ｜ ' + title
  if (document.hidden && window.Notification?.permission === 'granted') {
    try {
      notification = new Notification('pixel-office', { body: text, tag: 'knock' })
      notification.onclick = () => window.focus()
    } catch {}
  }
  const box = $('#knocks')
  box.innerHTML =
    '<div class="surface knock" role="status">' +
    icon(BellRing) +
    escape(text) +
    action('go', '行く', '行く', 'btn small primary') +
    action('later', 'あとで', 'あとで', 'btn small') +
    '</div>'
  function clearNotice() {
    notification?.close()
    notification = undefined
    document.title = title
  }
  function onVisibility() {
    if (Date.now() >= deadline) dismiss()
    else if (!document.hidden) clearNotice()
  }
  function dismiss() {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisibility)
    clearNotice()
    box.replaceChildren()
    dismissed()
  }
  const timer = window.setTimeout(dismiss, 30000)
  document.addEventListener('visibilitychange', onVisibility)
  $('[data-action=later]', box).onclick = dismiss
  $('[data-action=go]', box).onclick = () => {
    dismiss()
    if (Date.now() >= deadline) return tip('ノックの有効時間が過ぎました')
    go()
  }
  return { from: p.id, dismiss }
}

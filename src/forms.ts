import {
  Activity,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Dice5,
  MailPlus,
  Pencil,
  Shield,
  Trash2,
  UserRound,
  Volume2,
} from 'lucide'
import type { Avatar, Member, Profile, Settings } from './types'
import { choices, drawAvatar, originals } from './avatar'
import { $, action, api, closePanel, escape, icon, openPanel, panel, portrait, tip } from './ui'

const parts = {
  base: 'ベース',
  body: '体型・肌',
  hair: '髪型',
  face: '顔',
  top: '上着',
  bottom: 'ボトムス',
}
const keys = Object.keys(parts) as (keyof Avatar)[]

// The editor may be closed and reopened before the previous PATCH returns.
export let avatarWrite = Promise.resolve()

export function editAvatar(user: Profile, accountActive: () => boolean, onSaved: () => void) {
  const draft = { ...user.avatar }
  openPanel(
    'avatar',
    'アバターを作る',
    `
    <form>
      <div id="poses"></div>
      <div id="originals" role="group" aria-label="原画から選ぶ"></div>
      <label class="field">表示名<input name="name" required maxlength="24" value="${escape(user.name)}"></label>
      ${keys
        .map(
          (key) => `<div class="field"><span>${parts[key]}</span><div class="picker">
        ${action('prev-' + key, '前の' + parts[key], icon(ChevronLeft, 18), 'bare')}
        <output id="value-${key}"></output>
        ${action('next-' + key, '次の' + parts[key], icon(ChevronRight, 18), 'bare')}
      </div></div>`,
        )
        .join('')}
      <div class="actions">
      ${action('random', 'ランダム', icon(Dice5) + ' ランダム', 'btn')}
      <button class="btn primary">${user.first ? '次へ' : '保存'} ${icon(Check)}</button></div>
    </form>`,
    true,
    user.first,
  )
  const thumbnails = originals.map((avatar, i) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.title = '原画のキャラクター' + (i + 1)
    button.setAttribute('aria-label', button.title)
    button.append(drawAvatar(avatar, 0, 0))
    button.onclick = () => {
      Object.assign(draft, avatar)
      draw()
    }
    return button
  })
  $('#originals').append(...thumbnails)
  const draw = () => {
    $('#poses').replaceChildren(...([0, 1, 2, 3] as const).map((d) => drawAvatar(draft, d, 0)))
    thumbnails.forEach((button, i) => {
      const selected = keys.every((key) => draft[key] === originals[i][key])
      button.setAttribute('aria-pressed', String(selected))
    })
    for (const key of keys) $('#value-' + key).textContent = choices[key][draft[key]]
  }
  for (const key of keys) {
    for (const step of [-1, 1]) {
      $('[data-action="' + (step < 0 ? 'prev' : 'next') + '-' + key + '"]').onclick = () => {
        const n = choices[key].length
        draft[key] = (draft[key] + step + n) % n
        draw()
      }
    }
  }
  $('[data-action=random]').onclick = () => {
    for (const key of keys) draft[key] = Math.floor(Math.random() * choices[key].length)
    draw()
  }
  draw()
  const form = $<HTMLFormElement>('form', panel)
  form.onsubmit = (e) => {
    e.preventDefault()
    const name = $<HTMLInputElement>('input[name=name]', form).value.trim()
    if (!name) return tip('表示名を入力してください')
    const snapshot = { name, avatar: { ...draft } }
    const write: Promise<void> = avatarWrite.then(async () => {
      if (!accountActive()) return
      try {
        const updated = await api<Profile>('profile', 'PATCH', snapshot)
        if (!accountActive()) return
        Object.assign(user, { name: updated.name, avatar: updated.avatar, first: false })
        if (write === avatarWrite && panel.contains(form)) closePanel()
        onSaved()
      } catch (err) {
        if (accountActive() && write === avatarWrite) tip((err as Error).message)
      }
    })
    avatarWrite = write
  }
}

export const deviceFields = `<label class="field">マイク<select name="mic"></select></label>
  <label class="field">カメラ<select name="camera"></select></label>`

export async function loadDevices(settings: Settings, root: HTMLElement) {
  const devices = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? []
  for (const kind of ['mic', 'camera'] as const) {
    const select = $<HTMLSelectElement>('select[name=' + kind + ']', root)
    if (!select) continue
    const value = select.options.length ? select.value : settings[kind]
    select.replaceChildren(new Option('システム既定', ''))
    devices
      .filter((d) => d.kind === (kind === 'mic' ? 'audioinput' : 'videoinput') && d.deviceId)
      .forEach((d, i) => {
        select.add(
          new Option(d.label || (kind === 'mic' ? 'マイク ' : 'カメラ ') + (i + 1), d.deviceId),
        )
      })
    if (value && !Array.from(select.options).some((o) => o.value === value))
      select.add(new Option('保存済みの機器（未検出）', value))
    select.value = value
  }
}
export function showSettings(
  user: Profile,
  save: (draft: Settings) => Promise<void>,
  demo: boolean,
) {
  openPanel(
    'settings',
    '設定',
    `
    <div class="person">${portrait(user.avatar)}<div class="grow">${escape(user.name)}</div>
      ${action('avatar', '見た目を変更', icon(Pencil, 16) + ' 見た目', 'btn small')}</div>
    <form>
    <h3>表示</h3>
    <label class="field">画質<select name="quality"><option value="auto">自動</option><option value="high">高</option><option value="mid">中</option><option value="low">低</option></select></label>
    <label class="field">見下ろし角<input name="pitch" type="range" min="15" max="60" value="${user.settings.pitch}"></label>
    <label class="field">カメラ距離<input name="distance" type="range" min="8" max="60" value="${user.settings.distance}"></label>
    <h3>デバイス</h3>${deviceFields}
    <p>ブラウザで使用を許可すると、機器名が表示されます。</p>
    <button class="btn primary full">保存</button>
    </form>
    <h3>オフィス</h3>
    ${action('notifications', 'ノックの通知を許可', icon(Volume2, 17) + ' ノックの通知を許可', 'row')}
    ${user.admin ? action('admin', 'メンバー管理', icon(Shield, 17) + ' メンバー管理' + icon(ArrowRight, 17), 'row') : ''}
    ${action('logout', 'ログアウト', icon(UserRound, 17) + ' ログアウト', 'row danger')}
    ${demo ? '<p>開発用デモです。1人のときはサンプルメンバーを表示します。</p>' : ''}
  `,
  )
  const form = $<HTMLFormElement>('form', panel)
  const quality = $<HTMLSelectElement>('select[name=quality]', form)
  quality.value = user.settings.quality
  void loadDevices(user.settings, form)
  form.onsubmit = async (e) => {
    e.preventDefault()
    const values = new FormData(form)
    const draft = {
      ...user.settings,
      quality: quality.value as Settings['quality'],
      pitch: Number(values.get('pitch')),
      distance: Number(values.get('distance')),
      mic: String(values.get('mic') ?? user.settings.mic),
      camera: String(values.get('camera') ?? user.settings.camera),
    }
    try {
      await save(draft)
      if (panel.contains(form)) closePanel()
      tip('設定を保存しました')
    } catch (err) {
      tip((err as Error).message)
    }
  }
}
export async function admin() {
  openPanel(
    'admin',
    'メンバー管理',
    `
    <form id="invite"><label>招待するメールアドレス<input type="email" maxlength="254" placeholder="name@example.com" required></label>
    <button class="btn primary full">${icon(MailPlus, 19)} 招待リンクを作成</button></form>
    <p>メールは自動送信されません。リンクをコピーして本人にお渡しください。</p>
    <div id="invite-url" aria-live="polite"></div>
    <h3 id="member-summary">メンバー・招待中</h3>
    <input id="find-member" type="search" aria-label="メンバーを検索" placeholder="名前・メールアドレスで検索">
    <div id="all-members"><p>読み込み中…</p></div>`,
  )
  const list = $('#all-members')
  const summary = $('#member-summary')
  const invite = $<HTMLFormElement>('#invite')
  const create = $<HTMLButtonElement>('button', invite)
  const url = $('#invite-url')
  const search = $<HTMLInputElement>('#find-member')
  let members: Member[] = []
  let request = 0
  let selected = ''
  // A later refresh can supersede the one started by a failed DELETE.
  // Keep each failure until a current list confirms what is still present.
  const failedRemovals = new Map<string, string>()
  function showLink(member: Member, link: string) {
    selected = member.id
    url.innerHTML =
      '<p>' +
      escape(member.email) +
      ' の招待リンク</p><div class="copy"><input aria-label="招待リンク" readonly>' +
      action('copy', 'コピー', icon(Clipboard), 'btn') +
      '</div>'
    const field = $<HTMLInputElement>('input', url)
    field.value = new URL(link, location.origin).href
    field.focus()
    field.select()
    $('button', url).onclick = async () => {
      field.select()
      try {
        await navigator.clipboard.writeText(field.value)
        tip('コピーしました')
      } catch {
        tip('選択したリンクをコピーしてください')
      }
    }
  }
  function render() {
    const filter = search.value.trim().toLowerCase()
    const pending = members.filter((m) => m.invited).length
    summary.textContent = `メンバー ${members.length - pending}人 ・ 招待中 ${pending}人`
    list.replaceChildren()
    for (const member of members) {
      if (
        !member.name.toLowerCase().includes(filter) &&
        !member.email.toLowerCase().includes(filter)
      )
        continue
      const row = document.createElement('div')
      row.className = 'person'
      row.innerHTML = `<div class="grow">${member.invited ? '招待中' : escape(member.name)}<p>${escape(member.email)}</p></div>`
      if (member.admin) row.append('管理者')
      else {
        const link = member.link
        if (member.invited && link) {
          row.insertAdjacentHTML(
            'beforeend',
            action('link', '招待リンクを表示', icon(Clipboard, 17), 'bare'),
          )
          $('[data-action=link]', row).onclick = () => showLink(member, link)
        }
        const label = member.invited ? '招待を取り消す' : 'メンバーを削除'
        row.insertAdjacentHTML(
          'beforeend',
          action('delete', label, icon(Trash2, 18), 'bare danger'),
        )
        const remove = $<HTMLButtonElement>('[data-action=delete]', row)
        remove.onclick = async () => {
          const question = member.invited
            ? member.email + ' の招待を取り消しますか？'
            : member.email +
              ' を削除しますか？現在の接続とログインが無効になり、チャットの発言者名は匿名になります。'
          if (!confirm(question)) return
          remove.disabled = true
          try {
            await api('members/' + encodeURIComponent(member.id), 'DELETE')
          } catch (err) {
            // The deletion may have committed before the reply was lost.
            failedRemovals.set(member.id, (err as Error).message)
            await refresh()
            return
          }
          if (!list.isConnected) return
          if (selected === member.id) url.replaceChildren()
          members = members.filter((m) => m.id !== member.id)
          render()
          await refresh()
        }
      }
      list.append(row)
    }
    if (!list.childElementCount) list.innerHTML = '<p>該当するメンバーはいません</p>'
  }
  async function refresh() {
    if (!list.isConnected) return
    const current = ++request
    try {
      const result = await api<Member[]>('members')
      if (!list.isConnected || current !== request) return
      members = result
      if (!members.some((m) => m.invited && m.id === selected)) url.replaceChildren()
      search.oninput = render
      render()
      const errors = new Set(members.map((m) => failedRemovals.get(m.id)).filter(Boolean))
      failedRemovals.clear()
      if (errors.size) tip([...errors].join(' '))
    } catch (err) {
      if (!list.isConnected || current !== request) return
      search.oninput = null
      summary.textContent = 'メンバー・招待中'
      url.replaceChildren()
      list.innerHTML = action('retry-list', '再読み込み', '一覧を再読み込み', 'btn full')
      $('button', list).onclick = refresh
      tip((err as Error).message)
    }
  }
  invite.onsubmit = async (e) => {
    e.preventDefault()
    if (create.disabled) return
    create.disabled = true
    try {
      const { member, link } = await api<{ member: Member; link: string }>('members', 'POST', {
        email: $<HTMLInputElement>('input', invite).value.trim(),
      })
      if (!invite.isConnected) return
      invite.reset()
      search.value = ''
      showLink(member, link)
      await refresh()
    } catch (err) {
      tip((err as Error).message)
    } finally {
      create.disabled = false
    }
  }
  await refresh()
}
export function help(diagnosing: boolean) {
  const label = diagnosing ? '診断を終了' : 'パフォーマンス診断'
  openPanel(
    'help',
    '操作ガイド',
    `
    <h3>オフィスを歩く</h3>
    ${[
      ['移動', 'W A S D', '↑ ← ↓ →'],
      ['目的地へ移動', '床をクリック'],
      ['座る', '空席をクリック', '近くで Space'],
      ['立ち上がる', '移動', 'Space'],
      ['90° 回転', 'Q', 'E', '左右にスワイプ'],
      ['ズーム', 'ホイール'],
      ['見下ろし角', 'R', 'F'],
      ['パネルを閉じる', 'Esc'],
    ]
      .map(
        ([name, ...keys]) =>
          '<div class="guide">' +
          name +
          '<span>' +
          keys.map((k) => '<kbd>' + k + '</kbd>').join('') +
          '</span></div>',
      )
      .join('')}
    <h3>会話とプライバシー</h3>
    <p>3 m 以内で声がはっきり聞こえ、8 m で消えます。カメラは近い順に4人まで表示します。画面共有はフロアで1人、8 m 以内の相手に届きます。</p>
    <p>名前を押すとノックできます。「集中中」「離席」では音声・映像・共有・ノックが止まります。在席状況は手動で切り替えます。</p>
    <p>録音・録画は禁止です。アプリは音声・映像を保存しません。チャットは全メンバーに公開され、30日間残ります。</p>
    <h3>開発者向け</h3>
    ${action(diagnosing ? 'end-diagnostics' : 'diagnostics', label, icon(Activity, 18) + label, 'row')}
    <p>描画と通信の状態をこのタブで確認します。計測結果は送信されません。</p>
  `,
  )
}

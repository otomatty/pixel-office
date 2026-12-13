import '@fontsource/pixelify-sans/latin-700.css'
import '@fontsource-variable/noto-sans-jp'
import './style.css'
import {
  ArrowRight,
  BellRing,
  ChevronDown,
  CircleHelp,
  Crosshair,
  DoorOpen,
  MessageSquareText,
  Mic,
  MicOff,
  Minus,
  MonitorUp,
  Plus,
  Settings as Cog,
  Smile,
  Users,
  Video,
  VideoOff,
  Volume2,
} from 'lucide'
import type { OfficeView } from './view'
import { supportsFloor, unavailable } from './readiness'
import { OfficeChat } from './chat'
import { OfficeMedia } from './media'
import { OfficeSocket } from './socket'
import { distance, outgoingTo } from './proximity'
import { canWalk } from './layout'
import { demoTeam } from './demo'
import { loadAvatars } from './avatar'
import { admin, deviceFields, editAvatar, help, loadDevices, showSettings } from './forms'
import {
  $,
  action,
  api,
  badge,
  bindAccount,
  brand,
  closePanel,
  closePopup,
  escape,
  icon,
  openPanel,
  panel,
  popup,
  portrait,
  presenceNames,
  tip,
  ui,
  video,
} from './ui'
import type {
  ClientEvent,
  Player,
  Presence,
  Profile,
  ServerEvent,
  Session,
  Settings,
} from './types'

const query = new URLSearchParams(location.search)
const invite = query.get('invite')
const world = $('#world')
let me: Profile
let demo = false
let iceInvalid = false
let iceServers: RTCIceServer[] | undefined
let view: OfficeView | undefined, socket: OfficeSocket | undefined, media: OfficeMedia
let others = new Map<string, Player>()
let chat: OfficeChat | undefined
let team: Player[] = []
let settingsTimer = 0
let meterTimer = 0
let remoteFrame = 0
let firstJoin = true
let entering = false
let generation = 0
let loggingOut = false
let knock: { from: string; dismiss: () => void } | undefined

function welcome(title: string, body: string) {
  ui.innerHTML = `<section class="welcome surface">${brand}<h1>${title}</h1>${body}</section>`
}
function login(reason?: string | null) {
  const messages = new Map([
    [
      'setup',
      ['ログインの準備中です', '管理者に Google ログインと初回管理者の設定を依頼してください。'],
    ],
    [
      'denied',
      [
        'オフィスに入れません',
        '管理者に招待を依頼するか、招待されたアカウントでログインしてください。',
      ],
    ],
    [
      'cancelled',
      [
        'ログインをキャンセルしました',
        '入室するには、もう一度 Google アカウントを選択してください。',
      ],
    ],
    [
      'failed',
      [
        'ログインを完了できませんでした',
        '認証の期限切れや通信エラーの可能性があります。もう一度お試しください。',
      ],
    ],
  ])
  const [title, message] = messages.get(reason ?? '') ?? [
    invite ? 'オフィスに招待されました' : 'オフィスにログイン',
    '招待されたメールアドレスでログインしてください。',
  ]
  const link = '/api/login' + (invite ? '?invite=' + encodeURIComponent(invite) : '')
  welcome(
    title,
    `
    <div class="office-host">${escape(location.host)}</div>
    <p>${message}</p>
    ${
      reason === 'setup'
        ? '<a class="btn full" href="/">再読み込み</a>'
        : `<a class="btn primary full" href="${link}">${demo ? 'デモにログイン' : 'Google でログイン'} ${icon(ArrowRight)}</a>`
    }
    <details class="privacy"><summary>利用ルールとデータの扱い</summary>
      <p>招待制のオフィスです。録音・録画は禁止です。Google の確認済みメールアドレス、ユーザー ID、表示名をアカウントに使用します。</p>
      <p>見た目、設定、最後の位置と在席状況を保存します。チャットはメンバー全員が読め、30日間保存されます。</p>
      <p>アプリは通話や画面共有を保存しません。端末間で直接接続すると、相手に IP アドレスが伝わる場合があります。</p>
    </details>`,
  )
}

async function start() {
  const session = await api<Session>('session')
  demo = session.demo
  iceServers = session.iceServers
  iceInvalid = !!session.iceInvalid
  const failure = query.has('denied') ? 'denied' : query.get('auth')
  if (failure || invite || !session.user)
    return login(session.loginReady === false ? 'setup' : failure)
  await loadAvatars()
  me = session.user
  bindAccount(me.id, () => lost(4001))
  confirmedSettings = { ...me.settings }
  if (!supportsFloor()) return floorUnavailable()
  if (me.first) openAvatar()
  else if (demo && !query.has('ready')) await enter()
  else prepare()
}
function openAvatar() {
  const session = generation
  editAvatar(me, () => {
    if (session !== generation) return
    if (view) {
      profile()
      roster()
    } else prepare()
  })
}
function floorUnavailable() {
  welcome(
    'フロアを表示できません',
    `
    <p>3D オフィスには WebGL 2 が必要です。PC の Chrome または Edge を最新版に更新し、ブラウザのグラフィック アクセラレーションを有効にして再起動してください。</p>
    ${action('reload', '再読み込み', '再読み込み', 'btn primary full')}
    ${action('logout', 'ログアウト', 'ログアウト', 'row center')}`,
  )
}
function initMedia() {
  media = new OfficeMedia({
    send: (to, data) => socket?.send({ type: 'signal', to, data }),
    requestShare: (request, active) => socket?.send({ type: 'share', request, active }) ?? false,
    change: mediaChanged,
    error: (message) => {
      const alert = $('#device-error')
      if (!alert || !panel.hidden) return tip(message)
      alert.textContent = message
      alert.hidden = false
    },
    iceServers,
  })
}

function prepare() {
  if (!media) initMedia()
  const limits = [
    ...new Set((['mic', 'camera', 'share'] as const).map(unavailable).filter(Boolean)),
  ]
  welcome(
    '入室の準備',
    `
    <div class="person">${portrait(me.avatar)}<div class="grow">${escape(me.name)}</div>${action('avatar', '見た目を変更', '見た目を変更', 'btn small')}</div>
    ${iceInvalid ? '<p class="warning">通話の中継設定に問題があります。直接接続できない相手には音声・映像が届きません。管理者にご連絡ください。</p>' : ''}
    ${limits.length ? '<p class="warning">' + limits.join(' ') + ' チャットは利用できます。</p>' : ''}
    <div id="preview"></div>
    <div class="device-check">${action('mic', 'マイクをオン', '')}${action('camera', 'カメラをオン', '')}<meter aria-label="マイク入力" min="0" max="1" value="0"></meter>${action('speaker', 'テスト音を再生', icon(Volume2, 17) + ' テスト音', 'btn small')}</div>
    <p id="device-error" role="alert" class="warning" hidden></p>
    ${deviceFields}
    <label class="field">在席状況<select name="presence">${Object.entries(presenceNames)
      .map(([k, label]) => '<option value="' + k + '">' + label + '</option>')
      .join('')}</select></label>
    <p>マイク・カメラはブラウザで許可すると使えます。8 m 以内の人に届きます。録音・録画は禁止です。</p>
    ${action('enter', 'オフィスに入る', 'オフィスに入る ' + icon(ArrowRight), 'btn primary full')}
    ${action('logout', 'ログアウト', 'ログアウト', 'row center')}`,
  )
  for (const kind of ['camera', 'mic'] as const) {
    const select = $<HTMLSelectElement>('select[name=' + kind + ']', ui)
    select.onchange = () => {
      $('#device-error').hidden = true
      me.settings[kind] = select.value
      void media.switchDevice(kind, select.value)
    }
  }
  const presence = $<HTMLSelectElement>('select[name=presence]')
  presence.value = me.presence
  presence.onchange = () => setPresence(presence.value as Presence)
  mediaChanged()
}
function hud() {
  ui.innerHTML = `
  <div class="top-left surface">${brand}<span class="link-state" role="status" title="接続中"><i></i><i></i><i></i><i></i></span></div>
  <button id="audience" data-action="members" class="surface" hidden>${icon(Users, 16)} <span></span></button>
  <div class="top-right group">
    ${action('members', 'メンバー', icon(Users, 22) + '<b id="count">1</b>', 'key members-key')}
    ${action('settings', '設定', icon(Cog, 23))}
    ${action('help', '操作ガイド', icon(CircleHelp, 23))}
  </div>
  <div id="videos"></div>
  <button id="profile" data-action="presence" aria-label="在席状況" class="surface"></button>
  <nav class="dock surface" aria-label="通話コントロール">
    ${action('mic', 'マイクをオン', '')}${action('camera', 'カメラをオン', '')}${action('share', '画面共有を開始', '')}
    <span class="divider"></span>
    ${action('reactions', 'リアクション', icon(Smile, 25))}
    ${action('chat', 'チャット', icon(MessageSquareText, 24) + '<span id="unread" hidden></span>')}
    <span class="divider"></span>
    ${action('exit', '退出', icon(DoorOpen, 24), 'key leave')}
  </nav>
  <div class="zoom group">
    ${action('closer', '拡大', icon(Plus))}${action('reset', '視点をリセット', icon(Crosshair))}${action('further', '縮小', icon(Minus))}
  </div>
  <div id="network">接続中…</div>`
  profile()
}
function profile() {
  if (!view) return
  $('#profile').innerHTML =
    portrait(me.avatar) +
    '<span class="my-name">' +
    escape(me.name) +
    badge(me.presence) +
    '</span>' +
    icon(ChevronDown, 18)
}
async function enter(save = false) {
  if (view || entering || loggingOut) return
  entering = true
  const session = generation
  try {
    if (save) await saveSettings(me.settings)
    if (session !== generation) return
    const { OfficeView } = await import('./view')
    if (session !== generation) return
    firstJoin = true
    if (!media) initMedia()
    if (navigator.userActivation?.isActive) media.resume()
    closePanel()
    view = new OfficeView(
      world,
      me,
      me.settings,
      ({ x, z, dir }) => {
        socket?.send({ type: 'update', patch: { x, z, dir } })
        mix()
      },
      () => {
        mix()
        clearTimeout(settingsTimer)
        settingsTimer = window.setTimeout(
          () => saveSettings(me.settings).catch((err) => tip(err.message)),
          650,
        )
      },
      (id) => (id === me.id ? presencePopup() : members(id)),
      (seat, request) => transmit({ type: 'sit', seat, request }),
    )
    clearInterval(meterTimer)
    hud()
    mediaChanged()
    chat = new OfficeChat(me.id, transmit)
    socket = new OfficeSocket(me.id, receive, lost)
  } finally {
    entering = false
  }
}
function stop() {
  generation++
  clearInterval(meterTimer)
  clearTimeout(settingsTimer)
  clearTimeout(remoteFrame)
  remoteFrame = 0
  team = []
  socket?.dispose()
  socket = undefined
  media?.dispose()
  view?.dispose()
  view = undefined
  world.replaceChildren()
  knock?.dismiss()
  others.clear()
  chat?.dispose()
  chat = undefined
  closePanel()
}
function lost(code: number) {
  if ([4001, 4002, 4003].includes(code)) {
    stop()
    welcome(
      (
        {
          4001: 'ログインが必要です',
          4002: '別のタブで入室しました',
          4003: 'オフィスは満員です',
        } as Record<number, string>
      )[code],
      '<a class="btn primary full" href="/?ready">準備画面に戻る</a>',
    )
    return
  }
  knock?.dismiss()
  chat?.disconnected()
  view?.releaseSeat()
  if (media.share) tip('接続が切れたため画面共有を停止しました。')
  media.leave()
  others.clear()
  roster()
  renderVideos()
  $('#network').hidden = false
  $('#network').textContent = '再接続中…'
  $('.link-state').classList.remove('live')
  $('.link-state').title = '再接続中'
  const connection = socket
  void api<Session>('session')
    .then((session) => {
      if (socket === connection && !connection?.connected && session.user?.id !== me.id) lost(4001)
    })
    .catch(() => {})
}
function transmit(event: ClientEvent) {
  if (socket?.send(event)) return true
  tip('接続を確認しています。しばらくしてからお試しください。')
  return false
}
function receive(event: ServerEvent) {
  switch (event.type) {
    case 'share':
      media.shareResult(event.request, event.accepted)
      break
    case 'sit':
      view?.seatResult(event.request, event.accepted)
      mix()
      break
    case 'init': {
      const initial = event.players.find((p) => p.id === me.id)
      // The server moves a newly arrived player out of occupied spaces.
      // On reconnection keep the latest local position, including offline movement.
      if (!initial) return lost(4001)
      if (firstJoin) Object.assign(me, { x: initial.x, z: initial.z, dir: initial.dir, seat: null })
      firstJoin = false
      others = new Map(event.players.filter((p) => p.id !== me.id).map((p) => [p.id, p]))
      chat?.restore(event.messages)
      $('#network').hidden = true
      $('.link-state').classList.add('live')
      $('.link-state').title = '接続済み'
      transmit({
        type: 'update',
        patch: { x: me.x, z: me.z, dir: me.dir, presence: me.presence, ...flags() },
      })
      roster()
      break
    }
    case 'join':
      if (event.player.id !== me.id) others.set(event.player.id, event.player)
      roster()
      break
    case 'leave':
      if (knock?.from === event.id) knock.dismiss()
      others.delete(event.id)
      roster()
      break
    case 'update': {
      if (event.id === me.id) {
        if (event.patch.share === false && media.share) void media.toggle('share')
        return
      }
      const player = others.get(event.id)
      if (!player) return
      const nearby = Math.hypot(me.x - player.x, me.z - player.z) < 8
      Object.assign(player, event.patch)
      if (knock?.from === player.id && player.presence !== 'ok') knock.dismiss()
      // Merge concurrent position packets before updating 3D and audio. Media
      // switches and crossing the audible boundary still take effect immediately.
      const urgent =
        event.patch.presence || ['seat', 'audio', 'video', 'share'].some((k) => k in event.patch)
      const nowNearby = Math.hypot(me.x - player.x, me.z - player.z) < 8
      if (urgent || nearby !== nowNearby) mix()
      if ('speaking' in event.patch || event.patch.presence) view?.updateStatus(player)
      const geometry = ['x', 'z', 'dir', 'seat', 'avatar'].some((key) => key in event.patch)
      if (geometry && !remoteFrame)
        remoteFrame = window.setTimeout(() => {
          remoteFrame = 0
          view?.sync(team)
          mix()
        }, 30)
      if (event.patch.presence) updateMembers()
      break
    }
    case 'signal':
      mix()
      media.receive(event.from, event.data)
      break
    case 'knock':
      incomingKnock(event.from)
      break
    case 'knockSent': {
      const recipient = others.get(event.to)
      tip(recipient ? recipient.name + ' さんをノックしました' : 'ノックを送信しました')
      break
    }
    case 'reaction':
      view?.react(event.from, event.emoji)
      break
    case 'chat':
      chat?.receive(event.message)
      break
    case 'error':
      if (event.chatId) chat?.failed(event.chatId)
      tip(event.message)
      break
  }
}
function roster() {
  team = [me, ...(demo && !others.size ? demoTeam() : others.values())]
  $('#count').textContent = String(team.length)
  $('.members-key').title = demo && !others.size ? 'メンバー（デモ5人を含む）' : 'メンバー'
  view?.sync(team)
  updateMembers()
  mix()
  if (view) renderVideos()
}
function mix() {
  if (socket?.connected) media.update(me, [...others.values()], me.settings.yaw)
  updateAudience()
}
function updateAudience() {
  if (!view) return
  const button = $('#audience')
  const sending = !!socket?.connected && me.presence === 'ok' && (me.audio || me.video || me.share)
  button.hidden = !sending
  const listing = panel.dataset.page === 'members'
  if (!sending && !listing) return
  let count = 0
  for (const player of others.values()) {
    const sent = sending ? outgoingTo(me, player, team) : undefined
    const labels = []
    if (sent?.audio) labels.push('音声')
    if (sent?.video) labels.push('カメラ')
    if (sent?.share) labels.push('画面')
    if (labels.length) count++
    if (!listing) continue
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
  if (sending) {
    const label = '配信対象 ' + count + '人'
    const span = $('span', button)
    if (span.textContent !== label) span.textContent = label
  }
}
function flags() {
  return {
    audio: media.mic,
    video: media.camera,
    speaking: media.speaking.has(me.id),
  }
}
function mediaChanged() {
  const changed =
    me.audio !== media.mic ||
    me.video !== media.camera ||
    me.share !== media.sharing ||
    me.speaking !== media.speaking.has(me.id)
  Object.assign(me, flags(), { share: media.sharing })
  if (view && changed) {
    socket?.send({ type: 'update', patch: flags() })
    view.updateStatus(me)
  }
  const controls = [
    ['mic', media.mic, media.mic ? 'マイクをオフ' : 'マイクをオン', media.mic ? Mic : MicOff],
    [
      'camera',
      media.camera,
      media.camera ? 'カメラをオフ' : 'カメラをオン',
      media.camera ? Video : VideoOff,
    ],
    ['share', media.share, media.share ? '画面共有を停止' : '画面共有を開始', MonitorUp],
  ] as const
  for (const [kind, on, title, image] of controls) {
    const btn = $<HTMLButtonElement>('[data-action=' + kind + ']', ui)
    if (!btn) continue
    btn.setAttribute('aria-label', title)
    btn.setAttribute('aria-pressed', String(on))
    const reason = !on && unavailable(kind)
    btn.disabled = !!reason
    btn.title = reason || title
    btn.innerHTML = icon(image, 24)
    btn.classList.toggle('active', on)
  }
  if (view) {
    renderVideos()
    updateAudience()
  } else if ($('#preview')) {
    const meter = $<HTMLMeterElement>('meter', ui)
    clearInterval(meterTimer)
    meter.value = 0
    if (media.mic)
      meterTimer = window.setInterval(() => {
        if (!document.hidden) meter.value = media.level
      }, 100)
    $('#preview').replaceChildren(...(media.preview ? [video(media.preview)] : []))
    void loadDevices(me.settings, ui)
  }
}
function renderVideos() {
  const strip = $('#videos')
  const visible = new Set<MediaStream>()
  function attach(stream: MediaStream | undefined, p: Player, screen: boolean) {
    if (!stream) return
    visible.add(stream)
    const current = [...strip.querySelectorAll('video')].find((el) => el.srcObject === stream)
    const tile = current?.closest('button') ?? document.createElement('button')
    if (!current) {
      tile.className = screen ? 'tile screen' : 'tile'
      const player = video(stream, p === me ? 'local-video' : 'remote-video')
      // A negotiated WebRTC track can be live and unmuted before the first
      // frame arrives. Don't present an empty or clickable tile in that state.
      if (p !== me) {
        tile.hidden = true
        player.onloadeddata = () => {
          tile.hidden = false
        }
      }
      tile.append(player, document.createElement('span'))
      strip.append(tile)
      if (tile.hidden) void player.play().catch(() => {})
    }
    const title = p.name + (screen ? ' の画面' : '')
    tile.lastChild!.textContent =
      p.name + (screen ? (p === me && !media.sharing ? '・確認中' : '・画面共有') : '')
    if (panel.dataset.page === 'video' && panel.querySelector('video')?.srcObject === stream) {
      $('h2', panel).textContent = title
      panel.setAttribute('aria-label', title)
    }
    tile.onclick = () => {
      openPanel('video', title, '', true)
      $('section', panel).append(video(stream))
    }
  }
  attach(media.screen, me, true)
  attach(media.preview, me, false)
  for (const [id, streams] of media.streams) {
    const player = others.get(id)
    if (player) {
      attach(streams.share, player, true)
      attach(streams.camera, player, false)
    }
  }
  for (const el of strip.querySelectorAll('video'))
    if (!visible.has(el.srcObject as MediaStream)) el.parentElement?.remove()
  if (
    panel.dataset.page === 'video' &&
    !visible.has($<HTMLVideoElement>('video', panel).srcObject as MediaStream)
  )
    closePanel()
}
// Keep the editor and camera on the latest local values. Queue immutable
// snapshots in submission order; an acknowledgement never rewrites the view.
let settingsQueue = Promise.resolve()
let confirmedSettings: Settings | undefined
let latestSave = 0

function applySettings(next: Settings) {
  const previous = { ...me.settings }
  Object.assign(me.settings, next)
  view?.refresh()
  for (const kind of ['mic', 'camera'] as const) {
    if (previous[kind] !== next[kind]) void media.switchDevice(kind, next[kind])
  }
}

function saveSettings(draft: Settings) {
  clearTimeout(settingsTimer)
  const session = generation
  const revision = ++latestSave
  const snapshot = { ...draft }
  if (draft !== me.settings) applySettings(snapshot)
  const write = settingsQueue.then(async () => {
    try {
      await api('profile', 'PATCH', { settings: snapshot })
      confirmedSettings = snapshot
    } catch (error) {
      if (session === generation && revision === latestSave && confirmedSettings) {
        // Preserve direct camera or device changes made while waiting for the response.
        const restored = { ...me.settings }
        for (const key of Object.keys(snapshot) as (keyof Settings)[]) {
          if (restored[key] === snapshot[key])
            Object.assign(restored, { [key]: confirmedSettings[key] })
        }
        applySettings(restored)
      }
      throw error
    }
  })
  settingsQueue = write.catch(() => {})
  return write
}
function setPresence(presence: Presence) {
  me.presence = presence
  if (presence !== 'ok') {
    media.stopDevices()
    knock?.dismiss()
  }
  socket?.send({ type: 'update', patch: { presence } })
  if (view) {
    profile()
    view.updateStatus(me)
    updateMembers()
    mix()
  }
  closePopup()
}
function presencePopup() {
  if (popup.className === 'surface presence') return closePopup()
  popup.className = 'surface presence'
  popup.innerHTML =
    (Object.keys(presenceNames) as Presence[])
      .map((p) =>
        action(
          'presence-' + p,
          presenceNames[p],
          badge(p),
          'row ' + (me.presence === p ? 'chosen' : ''),
        ),
      )
      .join('') + '<p>集中中・離席では通話とノックが止まります</p>'
}
function members(id?: string) {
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
  updateMembers()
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
function updateMembers() {
  if (panel.dataset.page !== 'members') return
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
        if (p.id.startsWith('demo-')) {
          view?.react(p.id, '👋')
          tip('デモメンバーが手を振りました')
        } else transmit({ type: 'knock', to: p.id })
        closePanel()
      }
    }
    list.append(row)
  }
  filterMembers()
  updateAudience()
  if (demo && !others.size)
    list.insertAdjacentHTML(
      'beforeend',
      '<p>デモメンバーを表示中です。別のブラウザで入室すると、実際のメンバーだけが表示されます。</p>',
    )
}
function incomingKnock(id: string) {
  const p = others.get(id)
  if (!p || p.presence !== 'ok' || me.presence !== 'ok') return
  knock?.dismiss()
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
    knock = undefined
  }
  const timer = window.setTimeout(dismiss, 30000)
  knock = { from: id, dismiss }
  document.addEventListener('visibilitychange', onVisibility)
  $('[data-action=later]', box).onclick = dismiss
  $('[data-action=go]', box).onclick = () => {
    dismiss()
    if (Date.now() >= deadline) return tip('ノックの有効時間が過ぎました')
    const target = others.get(id)
    if (!target) return tip('相手は退出しました')
    if (target.presence !== 'ok') return tip('相手は応答できません')
    for (const radius of [1.25, 2, 2.75]) {
      for (let i = 0; i < 12; i++) {
        const x = target.x + radius * Math.cos((i * Math.PI) / 6),
          z = target.z + radius * Math.sin((i * Math.PI) / 6)
        if (!canWalk(x, z) || team.some((p) => p !== me && Math.hypot(p.x - x, p.z - z) < 1.1))
          continue
        view?.relocate(x, z)
        transmit({ type: 'update', patch: { x, z } })
        view?.sync(team)
        mix()
        return
      }
    }
    tip('相手の近くに移動できる場所がありません')
  }
}
async function dispatch(id: string) {
  if (panel.dataset.page === id && ['chat', 'settings', 'members', 'help'].includes(id))
    return closePanel()
  switch (id) {
    case 'reload':
      location.reload()
      break
    case 'close':
      closePanel()
      break
    case 'members':
      members()
      break
    case 'presence':
      presencePopup()
      break
    case 'chat':
      chat?.open()
      break
    case 'settings':
      showSettings(me, saveSettings, demo)
      break
    case 'admin':
      await admin()
      break
    case 'avatar':
      openAvatar()
      break
    case 'enter':
      media.resume()
      await enter(true)
      break
    case 'exit':
      openPanel(
        'exit',
        'オフィスを退出しますか？',
        '<p>通話と画面共有を終了し、準備画面に戻ります。</p><div class="actions">' +
          action('close', 'キャンセル', 'キャンセル', 'btn') +
          action('confirm', '退出する', '退出する', 'btn primary') +
          '</div>',
        true,
      )
      break
    case 'confirm':
      void saveSettings(me.settings).catch((err) => tip(err.message))
      stop()
      initMedia()
      prepare()
      break
    case 'logout': {
      if (loggingOut) return
      loggingOut = true
      // End capture and clear private content immediately, including offline.
      stop()
      const session = generation
      tip('')
      welcome('ログアウトしています…', '')
      try {
        await api('logout', 'POST')
        if (session === generation) login()
      } catch {
        if (session === generation)
          welcome(
            'ログアウトを確認できませんでした',
            '<p>このタブの通話と画面共有は停止しました。ログイン状態が残っている可能性があります。接続を確認して、もう一度ログアウトしてください。</p>' +
              action('logout', 'もう一度ログアウト', 'もう一度ログアウト', 'btn primary full'),
          )
      } finally {
        loggingOut = false
      }
      break
    }
    case 'notifications':
      if (!window.Notification) return tip('このブラウザでは通知が使えません')
      tip(
        (await Notification.requestPermission()) === 'granted'
          ? 'ノックの通知を許可しました'
          : 'ブラウザの通知設定を確認してください',
      )
      break
    case 'help':
      help()
      break
    case 'closer':
      view?.zoom(-3)
      break
    case 'further':
      view?.zoom(3)
      break
    case 'reset':
      view?.reset()
      break
    case 'speaker':
      media.testSpeaker()
      break
    case 'mic':
    case 'camera':
    case 'share':
      if (me.presence !== 'ok') return tip('在席状況を「話しかけてOK」に変更してください')
      if (id === 'share' && !media.share && !socket?.connected)
        return tip('接続後に画面共有を開始してください。')
      if (id === 'share' && !media.share && team.some((p) => p !== me && p.share))
        return tip('すでに画面共有中のメンバーがいます')
      if ($('#device-error')) $('#device-error').hidden = true
      await media.toggle(id, id === 'share' ? undefined : me.settings[id])
      break
    case 'reactions':
      if (popup.className === 'surface reactions') return closePopup()
      popup.className = 'surface reactions'
      popup.innerHTML = ['👋', '👍', '❤️', '👏', '🎉', '☕', '😂', '💡']
        .map((emoji) => action('react-' + emoji, emoji, emoji, 'bare'))
        .join('')
      break
    default:
      if (id.startsWith('presence-')) setPresence(id.slice(9) as Presence)
      if (id.startsWith('react-')) {
        transmit({ type: 'reaction', emoji: id.slice(6) })
        closePopup()
      }
  }
}
document.addEventListener('click', (e) => {
  const el = e.target as HTMLElement
  const btn = el.closest<HTMLElement>('[data-action]')
  const id = btn?.dataset.action
  if (
    !popup.contains(el) &&
    !el.closest('.nameplate.self') &&
    id !== 'presence' &&
    id !== 'reactions'
  )
    closePopup()
  if (id) void dispatch(id).catch((err) => tip(err.message))
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (popup.firstChild) closePopup()
    else if (!me?.first) closePanel()
  }
})
navigator.mediaDevices?.addEventListener?.('devicechange', () => {
  if ($('#preview')) void loadDevices(me.settings, ui)
  if (panel.dataset.page === 'settings') void loadDevices(me.settings, panel)
})
document.addEventListener('pointerdown', () => media?.resume())
document.addEventListener('keydown', () => media?.resume(), { once: true })
window.addEventListener('pagehide', () => {
  if (media) stop()
})
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload()
})
welcome('接続中…', '')
start().catch((err) => {
  console.error(err)
  welcome(
    'オフィスを開けませんでした',
    '<p>ネットワークと WebGL 2 の設定をご確認ください。</p>' +
      action('reload', '再読み込み', '再読み込み', 'btn primary'),
  )
})

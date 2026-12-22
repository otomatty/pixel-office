import '@fontsource/pixelify-sans/latin-700.css'
import '@fontsource-variable/noto-sans-jp'
import './style.css'
import {
  ChevronDown,
  CircleHelp,
  Crosshair,
  DoorOpen,
  MessageSquareText,
  Minus,
  Plus,
  Settings as Cog,
  Smile,
  Users,
} from 'lucide'
import type { Diagnostics } from './diagnostics'
import type { OfficeView } from './view'
import { supportsFloor } from './readiness'
import { floorUnavailable, login, prepareEntry, refreshEntryProfile, welcome } from './entry'
import { OfficeChat } from './chat'
import { OfficeMedia } from './media'
import { OfficeSocket } from './socket'
import { distance } from './proximity'
import { renderControls, renderVideos } from './call-ui'
import { openMembers, renderMembers, renderAudience, showKnock } from './members'
import { SettingsQueue } from './settings'
import { approachPlayer, reactions } from './room-policy'
import { demoTeam } from './demo'
import { loadAvatars } from './avatar'
import { admin, editAvatar, help, loadDevices, showSettings } from './forms'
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
  TurnLease,
} from './types'

const query = new URLSearchParams(location.search)
const invite = query.get('invite')
const world = $('#world')
let me: Profile
let demo = false
let iceInvalid = false
let turnEnabled = false
let iceServers: RTCIceServer[] | undefined
let view: OfficeView | undefined, socket: OfficeSocket | undefined, media: OfficeMedia
let others = new Map<string, Player>()
let chat: OfficeChat | undefined
let diagnostics: Diagnostics | undefined
let team: Player[] = []
let settings: SettingsQueue
let settingsTimer = 0
let meterTimer = 0
let remoteFrame = 0
let firstJoin = true
let entering = false
let generation = 0
let sessionEnded = false
let loggingOut = false
let knock: { from: string; dismiss: () => void } | undefined

async function start() {
  const session = await api<Session>('session')
  demo = session.demo
  iceServers = session.iceServers
  iceInvalid = !!session.iceInvalid
  turnEnabled = !!session.turnEnabled
  const failure = query.has('denied') ? 'denied' : query.get('auth')
  if (failure || invite || !session.user)
    return login(demo, invite, session.loginReady === false ? 'setup' : failure)
  await loadAvatars()
  me = session.user
  bindAccount(me.id, () => lost(4001))
  settings = new SettingsQueue(
    me.settings,
    (snapshot) => api('profile', 'PATCH', { settings: snapshot }),
    (previous) => {
      view?.refresh()
      for (const kind of ['mic', 'camera'] as const) {
        if (previous[kind] !== me.settings[kind]) void media.switchDevice(kind, me.settings[kind])
      }
    },
  )
  if (!supportsFloor()) return floorUnavailable()
  if (me.first) openAvatar()
  else if (demo && !query.has('ready')) await enter()
  else prepare()
}
function openAvatar() {
  const floor = generation
  editAvatar(
    me,
    () => !sessionEnded,
    () => {
      if (view) {
        profile()
        roster()
      } else if (floor === generation) prepare()
      else refreshEntryProfile(me)
    },
  )
}
function initMedia() {
  media = new OfficeMedia({
    send: (to, data) => socket?.send({ type: 'signal', to, data }),
    requestShare: (request, active) => socket?.send({ type: 'share', request, active }) ?? false,
    change: mediaChanged,
    error: (message) => {
      diagnostics?.error('media')
      const alert = $('#device-error')
      if (!alert || !panel.hidden) return tip(message)
      alert.textContent = message
      alert.hidden = false
    },
    iceServers,
    requestTurn: turnEnabled
      ? (signal) => api<TurnLease>('turn', 'POST', undefined, signal)
      : undefined,
  })
}

function prepare() {
  if (!media) initMedia()
  prepareEntry(me, media, iceInvalid, setPresence)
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
function endDiagnostics() {
  diagnostics?.dispose()
  diagnostics = undefined
}

function stop(reason: 'leave' | 'logout' | 'disconnect' | 'pagehide') {
  // Leaving for the preparation screen keeps the account and its queued saves.
  if (reason !== 'leave') sessionEnded = true
  endDiagnostics()
  generation++
  settings.leave()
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
    stop('disconnect')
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
  diagnostics?.error('socket')
  knock?.dismiss()
  chat?.disconnected()
  view?.releaseSeat()
  if (media.share) tip('接続が切れたため画面共有を停止しました。')
  media.leave()
  others.clear()
  roster()
  renderVideos(me, others, media)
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
      const nearby = distance(me, player) < 8
      Object.assign(player, event.patch)
      if (knock?.from === player.id && player.presence !== 'ok') knock.dismiss()
      // Merge concurrent position packets before updating 3D and audio. Media
      // switches and crossing the audible boundary still take effect immediately.
      const urgent =
        event.patch.presence || ['seat', 'audio', 'video', 'share'].some((k) => k in event.patch)
      const nowNearby = distance(me, player) < 8
      if (urgent || nearby !== nowNearby) mix()
      if ('speaking' in event.patch || event.patch.presence) view?.updateStatus(player)
      if (event.patch.avatar) view?.sync(team)
      const geometry = ['x', 'z', 'dir', 'seat'].some((key) => key in event.patch)
      if (geometry && !remoteFrame)
        remoteFrame = window.setTimeout(() => {
          remoteFrame = 0
          view?.positionsChanged()
          mix()
        }, 30)
      if (event.patch.presence) updateMembers()
      break
    }
    case 'signal':
      if (remoteFrame) mix()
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
      diagnostics?.error('server')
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
  if (view) renderVideos(me, others, media)
}
function mix() {
  if (socket?.connected) media.update(me, [...others.values()], me.settings.yaw)
  updateAudience()
}
function updateAudience() {
  if (!view) return
  const sending = !!socket?.connected && me.presence === 'ok' && (me.audio || me.video || me.share)
  renderAudience(me, others, sending ? media.audience : undefined)
}
function flags() {
  return {
    audio: media.mic,
    video: media.camera,
    speaking: media.speaking.has(me.id),
  }
}
function mediaChanged() {
  const patch = flags()
  const changed =
    me.audio !== patch.audio ||
    me.video !== patch.video ||
    me.share !== media.sharing ||
    me.speaking !== patch.speaking
  Object.assign(me, patch, { share: media.sharing })
  if (view && changed) {
    socket?.send({ type: 'update', patch })
    view.updateStatus(me)
  }
  renderControls(media)
  if (view) {
    renderVideos(me, others, media)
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
function saveSettings(draft: Settings) {
  clearTimeout(settingsTimer)
  return settings.save(draft)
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
  openMembers(id)
  updateMembers()
}

function updateMembers() {
  if (panel.dataset.page !== 'members') return
  renderMembers(me, team, others, (p) => {
    if (p.id.startsWith('demo-')) {
      view?.react(p.id, '👋')
      tip('デモメンバーが手を振りました')
    } else transmit({ type: 'knock', to: p.id })
  })
  updateAudience()
}
function incomingKnock(id: string) {
  const p = others.get(id)
  if (!p || p.presence !== 'ok' || me.presence !== 'ok') return
  knock?.dismiss()
  knock = showKnock(
    p,
    () => {
      const target = others.get(id)
      if (!target) return tip('相手は退出しました')
      if (target.presence !== 'ok') return tip('相手は応答できません')
      const point = approachPlayer(
        target,
        team.filter((p) => p !== me),
      )
      if (!point) return tip('相手の近くに移動できる場所がありません')
      view?.relocate(point.x, point.z)
      transmit({ type: 'update', patch: point })
      view?.sync(team)
      mix()
    },
    () => {
      knock = undefined
    },
  )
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
      stop('leave')
      initMedia()
      prepare()
      break
    case 'logout': {
      if (loggingOut) return
      loggingOut = true
      // End capture and clear private content immediately, including offline.
      stop('logout')
      const session = generation
      tip('')
      welcome('ログアウトしています…', '')
      try {
        await api('logout', 'POST')
        if (session === generation) login(demo, invite)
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
      help(!!diagnostics)
      break
    case 'diagnostics': {
      const entry = view
      const { Diagnostics } = await import('./diagnostics')
      if (!view || entry !== view || !socket || diagnostics || panel.dataset.page !== 'help') return
      closePanel()
      diagnostics = new Diagnostics(view, media, socket)
      break
    }
    case 'end-diagnostics':
      if (panel.dataset.page === 'help') closePanel()
      endDiagnostics()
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
      popup.innerHTML = reactions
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
    else if (panel.hidden && diagnostics) endDiagnostics()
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
  if (me) stop('pagehide')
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

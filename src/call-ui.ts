import { Mic, MicOff, MonitorUp, Video, VideoOff } from 'lucide'
import type { OfficeMedia } from './media'
import { unavailable } from './readiness'
import type { Player } from './types'
import { $, closePanel, icon, openPanel, panel, ui, video } from './ui'

export function renderControls(media: OfficeMedia) {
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
}

export function renderVideos(me: Player, others: ReadonlyMap<string, Player>, media: OfficeMedia) {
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

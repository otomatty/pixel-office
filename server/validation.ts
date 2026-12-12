import { canWalk } from '../src/layout'
import type { Avatar, Changes, Player, Settings } from '../src/types'

export function validAvatar(value: Avatar) {
  return (
    value &&
    Object.keys(value).length === 6 &&
    (['base', 'body', 'hair', 'face', 'top', 'bottom'] as const).every(
      (key) =>
        Number.isInteger(value[key]) && value[key] >= 0 && value[key] < (key === 'base' ? 2 : 8),
    )
  )
}

export function validSettings(value: Settings) {
  return (
    value &&
    Object.keys(value).length === 6 &&
    Number.isFinite(value.yaw) &&
    Number.isFinite(value.pitch) &&
    value.pitch >= 15 &&
    value.pitch <= 60 &&
    Number.isFinite(value.distance) &&
    value.distance >= 8 &&
    value.distance <= 60 &&
    ['auto', 'low', 'mid', 'high'].includes(value.quality) &&
    [value.mic, value.camera].every((id) => typeof id === 'string' && id.length <= 512)
  )
}

// Accept only the fields that a player controls. An untrusted patch must never change identity.
export function sanitizePatch(player: Player, patch: Changes) {
  const next: Changes = {}
  if (patch.x !== undefined || patch.z !== undefined) {
    const { x = player.x, z = player.z } = patch
    if (!canWalk(x, z)) return
    Object.assign(next, { x, z })
  }
  if (Number.isFinite(patch.dir)) next.dir = patch.dir
  if (patch.presence && ['ok', 'focus', 'away'].includes(patch.presence))
    next.presence = patch.presence
  if (patch.avatar && validAvatar(patch.avatar)) next.avatar = patch.avatar
  for (const key of ['audio', 'video', 'share', 'speaking'] as const) {
    if (typeof patch[key] === 'boolean') next[key] = patch[key]
  }
  if (
    (next.presence ?? player.presence) !== 'ok' &&
    (next.presence || next.audio || next.video || next.share || next.speaking)
  ) {
    Object.assign(next, { audio: false, video: false, share: false, speaking: false })
  }
  if (next.audio === false || (next.speaking && !(next.audio ?? player.audio)))
    next.speaking = false
  return next
}

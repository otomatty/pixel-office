import type { Player } from './types'

type Participant = Pick<Player, 'id' | 'x' | 'z' | 'presence' | 'audio' | 'video' | 'share'>

export function distance(a: Participant, b: Participant) {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

export function spatialAudio(dx: number, dz: number, yaw: number) {
  const d = Math.hypot(dx, dz)
  const t = Math.max(0, Math.min((8 - d) / 5, 1))
  return {
    gain: t * t * (3 - 2 * t),
    // Camera right is +X at yaw 0. Soften the pan for coincident speakers.
    pan: Math.max(-1, Math.min(1, (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / Math.max(1, d))),
  }
}

// Both peers compute subscriptions from the same roster. Don't send video
// to a member who has four closer cameras, even if they can hear us.
export function wantsVideo(
  listener: Participant,
  people: Participant[],
  source: Participant,
  kind: 'video' | 'share',
) {
  if (
    !source[kind] ||
    listener.id === source.id ||
    source.presence !== 'ok' ||
    listener.presence !== 'ok'
  )
    return false
  const d = distance(listener, source)
  if (d >= 8) return false
  let limit = kind === 'video' ? 4 : 1
  for (const p of people) {
    if (p.id === listener.id || p.presence !== 'ok' || !p[kind]) continue
    const other = distance(listener, p)
    if ((other < d || (other === d && p.id < source.id)) && --limit === 0) return false
  }
  return true
}

// Use the same subscription rules for the user's audience and WebRTC tracks.
// These are intended recipients, not receipts for decoded audio or video.
export function outgoingTo(source: Participant, listener: Participant, people: Participant[]) {
  return {
    audio:
      source.audio &&
      source.presence === 'ok' &&
      listener.presence === 'ok' &&
      source.id !== listener.id &&
      distance(source, listener) < 8,
    video: wantsVideo(listener, people, source, 'video'),
    share: wantsVideo(listener, people, source, 'share'),
  }
}

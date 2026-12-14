import { outgoingTo } from './proximity'
import type { Player } from './types'

// These are per-sender ceilings. WebRTC still adapts each link to congestion.
// Keep the original voice budget and reduce video work first.
const voice = { maxBitrate: 32_000 }
const camera = [
  { maxBitrate: 160_000, maxFramerate: 15, scaleResolutionDownBy: 1 },
  { maxBitrate: 80_000, maxFramerate: 8, scaleResolutionDownBy: 1.5 },
  { maxBitrate: 48_000, maxFramerate: 5, scaleResolutionDownBy: 2 },
]
const screen = [
  { maxBitrate: 1_200_000, maxFramerate: 10 },
  { maxBitrate: 600_000, maxFramerate: 5 },
  { maxBitrate: 300_000, maxFramerate: 3 },
]

export type ConnectionHint = { saveData?: boolean; effectiveType?: string }

export function planUploads(self: Player, others: Player[], connection?: ConnectionHint) {
  const people = [self, ...others]
  const audience = new Map<string, ReturnType<typeof outgoingTo>>()
  let cameras = 0
  let screens = 0
  if (self.presence === 'ok' && (self.audio || self.video || self.share)) {
    for (const other of others) {
      const sent = outgoingTo(self, other, people)
      if (sent.audio || sent.video || sent.share) audience.set(other.id, sent)
      if (sent.video) cameras++
      if (sent.share) screens++
    }
  }
  const type = connection?.effectiveType
  const limited = connection?.saveData || type === 'slow-2g' || type === '2g' || type === '3g'
  const tier = (count: number) => (count > 8 ? 2 : limited || count > 4 ? 1 : 0)
  return {
    people,
    audience,
    limits: [voice, camera[tier(cameras)], screen[tier(screens)]] as const,
  }
}

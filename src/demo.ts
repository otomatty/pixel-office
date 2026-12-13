import { coworkers } from './layout'
import { originals } from './sprite'
import type { Player } from './types'

export function demoTeam(): Player[] {
  return coworkers.map((position, i) => {
    return {
      id: 'demo-' + i,
      ...position,
      name: ['ユイ', 'レン', 'ミオ', 'ソラ', 'リン'][i],
      avatar: { ...originals[i + 1] },
      dir: [Math.PI / 2, 0, 0, 0, -Math.PI / 2][i],
      presence: i === 1 ? 'focus' : i === 3 ? 'away' : 'ok',
      audio: false,
      video: false,
      share: false,
      speaking: false,
    }
  })
}

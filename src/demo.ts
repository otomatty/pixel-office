import { coworkers } from './layout'
import type { Player } from './types'

export function demoTeam(): Player[] {
  const presets = [
    [1, 1, 1, 1, 1, 3],
    [0, 4, 2, 2, 2, 2],
    [1, 2, 3, 4, 5, 0],
    [0, 6, 4, 3, 4, 1],
    [1, 0, 5, 7, 6, 5],
  ]
  return coworkers.map((position, i) => {
    const [base, body, hair, face, top, bottom] = presets[i]
    return {
      id: 'demo-' + i,
      ...position,
      name: ['ユイ', 'レン', 'ミオ', 'ソラ', 'リン'][i],
      avatar: { base, body, hair, face, top, bottom },
      dir: [Math.PI / 2, 0, 0, 0, -Math.PI / 2][i],
      presence: i === 1 ? 'focus' : i === 3 ? 'away' : 'ok',
      audio: false,
      video: false,
      share: false,
      speaking: false,
    }
  })
}

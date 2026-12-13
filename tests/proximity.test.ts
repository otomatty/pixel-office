import { test, expect } from 'bun:test'
import { outgoingTo, spatialAudio, wantsVideo } from '../src/proximity'

test('音声は3mまで等倍、8mで無音になる', () => {
  expect(spatialAudio(0, 0, 0)).toEqual({ gain: 1, pan: 0 })
  expect(spatialAudio(0, -3, 0).gain).toBe(1)
  expect(spatialAudio(5.5, 0, 0).gain).toBe(0.5)
  expect(spatialAudio(4, 4, 0).gain).toBeLessThan(0.5)
  expect(spatialAudio(0, 8, 0).gain).toBe(0)
  expect(spatialAudio(-6, -6, 0).gain).toBe(0)
})

test('カメラの右軸に合わせて定位する', () => {
  expect(spatialAudio(2, 0, 0).pan).toBe(1)
  expect(spatialAudio(2, 0, Math.PI).pan).toBe(-1)
  expect(spatialAudio(0, -2, Math.PI / 2).pan).toBe(1)
  expect(spatialAudio(0, 2, Math.PI).pan).toBeCloseTo(0)
})

test('近いカメラ4台と共有1本だけを対象にし、集中・離席・距離制限を優先する', () => {
  const self = {
    id: 'me',
    presence: 'ok' as const,
    x: 0,
    z: 0,
    audio: true,
    video: true,
    share: true,
  }
  const group = [self, ...[4, 2, 1, 5, 3, 8].map((n) => ({ ...self, id: String(n), x: n }))]
  group.push({ ...self, id: 'silent', presence: 'ok', video: false, share: false })
  expect(wantsVideo(self, group, group[1], 'video')).toBe(true)
  expect(wantsVideo(self, group, group[4], 'video')).toBe(false)
  expect(wantsVideo(self, group, group[2], 'share')).toBe(false)
  expect(wantsVideo(self, group, group[3], 'share')).toBe(true)
  expect(wantsVideo(self, group, group[0], 'share')).toBe(false)
  expect(wantsVideo({ ...self, presence: 'away' }, group, group[3], 'share')).toBe(false)
  expect(wantsVideo(self, group, { ...self, id: 'x', presence: 'focus' }, 'video')).toBe(false)
  const source = { ...self, id: 'x', z: 8 }
  expect(wantsVideo(self, [self, source], source, 'share')).toBe(false)
  source.z = 7.99
  expect(wantsVideo(self, [self, source], source, 'share')).toBe(true)
})

test('50人が同じ位置にいても名簿の順に左右されず4人に絞る', () => {
  const group = Array.from({ length: 50 }, (_, i) => ({
    id: String(i).padStart(2, '0'),
    presence: 'ok' as const,
    x: 0,
    z: 0,
    audio: true,
    video: true,
    share: false,
  }))
  const reversed = [...group].reverse()
  for (const me of group) {
    const expected = group.filter((peer) => peer !== me).slice(0, 4)
    const selected = group.filter((peer) => wantsVideo(me, reversed, peer, 'video'))
    expect(selected).toEqual(expected)
  }
})

test('配信対象は距離、集中中、カメラの購読上限を各メディアごとに反映する', () => {
  const sender = {
    id: 'speaker',
    x: 5,
    z: 0,
    presence: 'ok' as const,
    audio: true,
    video: true,
    share: true,
  }
  const viewer = { ...sender, id: 'viewer', x: 0, audio: false, video: false, share: false }
  const people = [
    sender,
    viewer,
    ...[1, 2, 3, 4].map((x) => ({ ...sender, id: String(x), x, share: false })),
  ]
  expect(outgoingTo(sender, viewer, people)).toEqual({ audio: true, video: false, share: true })
  expect(outgoingTo(sender, viewer, people.slice(0, 5))).toEqual({
    audio: true,
    video: true,
    share: true,
  })
  const off = { audio: false, video: false, share: false }
  expect(outgoingTo(sender, { ...viewer, x: -3 }, people)).toEqual(off)
  expect(outgoingTo(sender, { ...viewer, presence: 'focus' }, people)).toEqual(off)
  expect(outgoingTo({ ...sender, presence: 'away' }, viewer, people)).toEqual(off)
  expect(outgoingTo(sender, sender, people)).toEqual(off)
})

test('ミュート中も映像と画面共有を独立して配信し、離席中の近い人を枠に数えない', () => {
  const source = {
    id: 's',
    presence: 'ok' as const,
    audio: false,
    video: true,
    share: true,
    x: 2,
    z: 5,
  }
  const viewer = { ...source, id: 'v', x: 0 }
  const away = { ...viewer, id: 'a', presence: 'away' as const }
  const farther = { ...source, id: 'b', x: 3 }
  expect(outgoingTo(source, viewer, [viewer, away, farther, source])).toEqual({
    audio: false,
    video: true,
    share: true,
  })
  const silent = { ...source, audio: true, video: false, share: false }
  expect(outgoingTo(silent, viewer, [silent, viewer])).toEqual({
    audio: true,
    video: false,
    share: false,
  })
  expect(spatialAudio(2, 2, Math.PI / 4).pan).toBeCloseTo(0)
  expect(spatialAudio(3, 4, 0).pan).toBeCloseTo(0.6)
  expect(spatialAudio(0.25, 0, 0).pan).toBeCloseTo(0.25)
})

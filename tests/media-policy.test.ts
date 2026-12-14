import { expect, test } from 'bun:test'
import { planUploads } from '../src/media-policy'
import { defaultAvatar, type Player } from '../src/types'

const self: Player = {
  id: 'me',
  name: 'ハル',
  avatar: defaultAvatar,
  x: 0,
  z: 0,
  dir: 0,
  presence: 'ok',
  audio: true,
  video: true,
  share: true,
  speaking: false,
}
const listeners = Array.from({ length: 49 }, (_, i) => ({
  ...self,
  id: String(i),
  x: 2,
  audio: false,
  video: false,
  share: false,
}))

test('送信先の人数に応じて映像を軽くし、音声の上限は一定に保つ', () => {
  for (const [size, video, share] of [
    [1, 160000, 1200000],
    [4, 160000, 1200000],
    [5, 80000, 600000],
    [8, 80000, 600000],
    [9, 48000, 300000],
    [49, 48000, 300000],
  ]) {
    const { audience, limits } = planUploads(self, listeners.slice(0, size))
    expect(audience.size).toBe(size)
    expect(limits.map((limit) => limit.maxBitrate)).toEqual([32000, video, share])
  }
})

test('低速回線とデータ節約設定に追従し、未対応の環境では通常画質で開始する', () => {
  const recipients = listeners.slice(0, 3)
  const normal = planUploads(self, recipients)
  expect(normal.limits).toEqual(planUploads(self, recipients, { effectiveType: '4g' }).limits)
  for (const hint of [
    { saveData: true },
    ...['slow-2g', '2g', '3g'].map((effectiveType) => ({ effectiveType })),
  ]) {
    const { limits } = planUploads(self, recipients, hint)
    expect(limits[1]).toEqual({ maxBitrate: 80000, maxFramerate: 8, scaleResolutionDownBy: 1.5 })
    expect(limits[2]).toEqual({ maxBitrate: 600000, maxFramerate: 5 })
    expect(planUploads(self, listeners, hint).limits[1].maxBitrate).toBe(48000)
  }
})

test('配信先だけを数え、遠方・離席・他のカメラが優先される場合は帯域を割り当てない', () => {
  const hidden = [
    ...listeners.slice(0, 10).map((p) => ({ ...p, x: 8 })),
    { ...listeners[10], presence: 'away' as const },
  ]
  const { audience, limits } = planUploads(self, [...hidden, listeners[11]])
  expect([...audience.keys()]).toEqual(['11'])
  expect(limits[1].maxBitrate).toBe(160000)
  expect(limits[2]).toEqual({ maxBitrate: 1200000, maxFramerate: 10 })
  const group = listeners.slice(0, 9).map((p) => ({ ...p, video: true }))
  const plan = planUploads(self, group)
  expect(plan.people).toEqual([self, ...group])
  expect(plan.limits[1].maxBitrate).toBe(160000)
  expect(plan.limits[2].maxBitrate).toBe(300000)
  expect(plan.audience.get('0')).toEqual({ audio: true, video: false, share: true })
  expect(planUploads({ ...self, presence: 'focus' }, group).audience.size).toBe(0)
  expect(
    planUploads({ ...self, video: false, share: false, audio: false }, group).audience.size,
  ).toBe(0)
  for (const type of ['audio', 'video', 'share'] as const) {
    const one = planUploads(
      { ...self, video: false, share: false, audio: false, [type]: true },
      listeners,
    )
    expect(one.audience.size).toBe(49)
    expect(one.audience.get('0')![type]).toBe(true)
  }
})

test('全ての機器をオフにした場合や集中中は相手の距離やメディアを走査しない', () => {
  let reads = 0
  const other = {
    ...listeners[0],
    get id() {
      reads++
      return 'other'
    },
  }
  // With all devices off even outgoingTo would short-circuit before reading
  // a listener. Observe the iteration itself to catch a redundant second pass.
  const group = [other]
  let passes = 0
  const iterate = group[Symbol.iterator].bind(group)
  group[Symbol.iterator] = () => {
    passes++
    return iterate()
  }
  for (const user of [
    { ...self, audio: false, video: false, share: false },
    { ...self, presence: 'focus' as const },
  ]) {
    passes = 0
    expect(planUploads(user, group).audience.size).toBe(0)
    expect(passes).toBe(1)
    expect(reads).toBe(0)
  }
  expect(planUploads(self, [other]).audience.size).toBe(1)
  expect(reads).toBeGreaterThan(0)
})

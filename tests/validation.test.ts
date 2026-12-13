import { expect, test } from 'bun:test'
import { readProfileBody, sanitizePatch, validAvatar, validSettings } from '../server/validation'
import { defaultAvatar, defaultSettings, type Player, type Settings } from '../src/types'

test('アバターの全6項目で整数、上下限、余分なキーを検査する', () => {
  expect(validAvatar(defaultAvatar)).toBe(true)
  for (const key of Object.keys(defaultAvatar)) {
    const max = key === 'base' ? 1 : 7
    expect(validAvatar({ ...defaultAvatar, [key]: max })).toBe(true)
    for (const invalid of [-1, 0.5, max + 1, '0', null]) {
      expect(validAvatar({ ...defaultAvatar, [key]: invalid })).toBe(false)
    }
  }
  const extra = { ...defaultAvatar, admin: true }
  expect(validAvatar(extra)).toBe(false)
})

test('視点と機器設定は境界値を許可し、不正な型・範囲・画質を拒否する', () => {
  for (const quality of ['auto', 'low', 'mid', 'high'] as const) {
    expect(validSettings({ ...defaultSettings, pitch: 15, distance: 8, quality })).toBe(true)
    expect(validSettings({ ...defaultSettings, pitch: 60, distance: 60, quality })).toBe(true)
  }
  for (const key of ['mic', 'camera']) {
    expect(validSettings({ ...defaultSettings, [key]: 'a'.repeat(512) })).toBe(true)
    for (const invalid of ['a'.repeat(513), [], 1, null]) {
      expect(validSettings({ ...defaultSettings, [key]: invalid })).toBe(false)
    }
  }
  for (const patch of [
    { yaw: NaN },
    { yaw: Infinity },
    { pitch: '30' },
    { pitch: 14.99 },
    { pitch: 60.01 },
    { distance: '10' },
    { distance: 7.99 },
    { distance: 60.01 },
    { quality: 'ultra' },
    { admin: true },
  ]) {
    // Requests can contain JSON values outside the TypeScript client contract.
    expect(validSettings({ ...defaultSettings, ...patch } as Settings)).toBe(false)
  }
})

const player: Player = {
  id: 'me',
  name: 'ハル',
  avatar: defaultAvatar,
  x: 0,
  z: 1,
  dir: 0,
  presence: 'ok',
  audio: false,
  video: false,
  share: false,
  speaking: false,
}
const stopped = { audio: false, video: false, share: false, speaking: false }

test('片軸の移動はもう片方を保持し、着席中は立ち上がるまで方向を変えない', () => {
  expect(sanitizePatch(player, { x: 1 })).toEqual({ x: 1, z: 1 })
  expect(sanitizePatch(player, { z: 2 })).toEqual({ x: 0, z: 2 })
  expect(sanitizePatch(player, { dir: 1 })).toEqual({ dir: 1 })
  expect(sanitizePatch(player, { dir: Infinity })).toEqual({})
  const seated = { ...player, seat: 'desk' }
  expect(sanitizePatch(seated, { dir: 1 })).toEqual({})
  expect(sanitizePatch(seated, { z: 2, dir: 1 })).toEqual({ x: 0, z: 2, dir: 1, seat: null })
  expect(sanitizePatch(player, { avatar: defaultAvatar })).toEqual({ avatar: defaultAvatar })
  expect(sanitizePatch(player, { avatar: { ...defaultAvatar, face: 8 } })).toEqual({})
})

test('在席復帰時だけ配信を再開でき、ミュート時は発話中にしない', () => {
  const malformed = JSON.parse('{"presence":"unknown","audio":1}')
  expect(sanitizePatch(player, malformed)).toEqual({})
  for (const presence of ['focus', 'away'] as const) {
    const unavailable = { ...player, presence }
    expect(sanitizePatch(player, { presence })).toEqual({ presence, ...stopped })
    expect(sanitizePatch(unavailable, { dir: 1 })).toEqual({ dir: 1 })
    for (const key of Object.keys(stopped)) {
      expect(sanitizePatch(unavailable, { [key]: true })).toEqual(stopped)
    }
    const start = { presence: 'ok' as const, audio: true, speaking: true }
    expect(sanitizePatch(unavailable, start)).toEqual(start)
  }
  expect(sanitizePatch(player, { speaking: true })).toEqual({ speaking: false })
  const active = { ...player, audio: true }
  expect(sanitizePatch(active, { speaking: true })).toEqual({ speaking: true })
  expect(sanitizePatch(active, { audio: false })).toEqual({ audio: false, speaking: false })
})

test('本文を読む前にもサイズを検査し、読み終えたストリームのロックを解放する', async () => {
  const url = 'https://office.example.org/api/profile'
  expect(await readProfileBody(new Request(url))).toBe('')
  for (const length of [8192, 8193]) {
    const req = new Request(url, {
      method: 'PATCH',
      headers: { 'Content-Length': String(length) },
      body: 'a'.repeat(length),
    })
    const value = await readProfileBody(req)
    expect(value).toBe(length === 8192 ? 'a'.repeat(length) : null)
    expect(req.bodyUsed).toBe(length === 8192)
    expect(req.body?.locked).toBe(false)
  }
})

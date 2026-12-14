import { expect, test } from 'bun:test'
import { SettingsQueue } from '../src/settings'
import { defaultSettings, type Settings } from '../src/types'

test('設定は送信時の値で順番に保存し、先行する失敗で次の変更を上書きしない', async () => {
  const current = { ...defaultSettings }
  const writes: Settings[] = []
  let rejectFirst!: (error: Error) => void
  const firstWrite = new Promise<never>((_, reject) => {
    rejectFirst = reject
  })
  const queue = new SettingsQueue(
    current,
    async (snapshot) => {
      writes.push(snapshot)
      if (writes.length === 1) await firstWrite
    },
    () => {},
  )
  const draft = { ...current, mic: 'a' }
  const first = queue.save(draft)
  draft.mic = 'b'
  const second = queue.save(draft)
  draft.mic = 'c'
  expect(current.mic).toBe('b')
  // Let both submissions reach the queue while the first write is blocked.
  await Promise.resolve()
  expect(writes.map((s) => s.mic)).toEqual(['a'])
  rejectFirst(Error('first'))
  await expect(first).rejects.toThrow('first')
  await second
  expect(writes.map((s) => s.mic)).toEqual(['a', 'b'])
  expect(current.mic).toBe('b')
})

test('保存失敗時に確定値へ戻し、待機中に直接変更したズームと機器は維持する', async () => {
  const current = { ...defaultSettings }
  const previous: Settings[] = []
  const queue = new SettingsQueue(
    current,
    async (snapshot) => {
      if (snapshot.quality === 'low') throw Error('write')
    },
    (old) => previous.push(old),
  )
  current.quality = 'mid'
  await queue.save(current)
  expect(previous).toHaveLength(0)
  const pending = queue.save({ ...current, quality: 'low', camera: 'a', distance: 22 })
  current.distance = 30
  current.camera = 'b'
  await expect(pending).rejects.toThrow('write')
  expect(current).toEqual({ ...defaultSettings, quality: 'mid', camera: 'b', distance: 30 })
  expect(previous.map((s) => s.quality)).toEqual(['mid', 'low'])
})

test('退出後に失敗した保存からカメラや機器を再起動しない', async () => {
  const current = { ...defaultSettings }
  let changes = 0
  const queue = new SettingsQueue(
    current,
    async () => {
      throw Error('offline')
    },
    () => {
      changes++
    },
  )
  current.camera = 'new'
  const pending = queue.save(current)
  queue.leave()
  await expect(pending).rejects.toThrow('offline')
  expect(changes).toBe(0)
  expect(current.camera).toBe('new')
})

test('初回の保存で失敗したら入室時の設定へ戻す', async () => {
  const current = { ...defaultSettings }
  const queue = new SettingsQueue(
    current,
    async () => {
      throw Error('first')
    },
    () => {},
  )
  current.pitch = 37
  current.mic = 'external'
  await expect(queue.save(current)).rejects.toThrow('first')
  expect(current).toEqual(defaultSettings)
})

test('複数の保存を残して退出しても失敗した操作が再入室後に適用されない', async () => {
  const current = { ...defaultSettings }
  let changes = 0
  const queue = new SettingsQueue(
    current,
    async () => {
      throw Error('offline')
    },
    () => {
      changes++
    },
  )
  current.camera = 'first'
  const first = queue.save(current)
  current.camera = 'last'
  const second = queue.save(current)
  queue.leave()
  await Promise.all([
    expect(first).rejects.toThrow('offline'),
    expect(second).rejects.toThrow('offline'),
  ])
  expect(changes).toBe(0)
  expect(current.camera).toBe('last')
})

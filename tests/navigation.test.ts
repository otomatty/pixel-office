import { expect, test } from 'bun:test'
import { canWalk, coffeeTableX, spawn } from '../src/layout'
import { clear, route } from '../src/navigation'

test('壁の外と家具の中には進めず、見通せる床へは直行する', () => {
  const end = { x: -0.25, z: -2 }
  expect(route(spawn, end)).toEqual([end])
  for (const point of [
    { x: 0, z: 10 },
    { x: coffeeTableX, z: 0.2 },
  ]) {
    expect(clear(point, spawn)).toBe(false)
    expect(clear(spawn, point)).toBe(false)
    expect(route(spawn, point)).toEqual([])
    expect(route(point, spawn)).toEqual([])
  }
  expect(clear({ x: 1.7, z: 3.4 }, { x: 2.1, z: 2.9 })).toBe(true)
  const edge = { x: coffeeTableX, z: 1.55 }
  expect(canWalk(edge.x, edge.z)).toBe(true)
  expect(clear(edge, { ...edge, z: 1.75 })).toBe(true)
  expect(clear(edge, { ...edge, z: 1.54 })).toBe(false)
})

test('机の角と壁際の鉢植えを迂回し、見通せる区間には余分な中継点を作らない', () => {
  for (const [a, b] of [
    [
      { x: 1.82, z: 3.4 },
      { x: 1.95, z: 3.2 },
    ],
    [
      { x: -1.75, z: 3.5 },
      { x: -2.25, z: 3.2 },
    ],
    [
      { x: 15.65, z: 8.1 },
      { x: 14.3, z: 8.5 },
    ],
  ]) {
    for (const [start, end] of [
      [a, b],
      [b, a],
    ]) {
      expect(clear(start, end)).toBe(false)
      const path = route(start, end)
      expect(path).toHaveLength(2)
      expect(path.at(-1)).toEqual(end)
      let from = start
      for (const to of path) {
        expect(clear(from, to)).toBe(true)
        for (let i = 0; i <= 100; i++) {
          expect(
            canWalk(from.x + ((to.x - from.x) * i) / 100, from.z + ((to.z - from.z) * i) / 100),
          ).toBe(true)
        }
        from = to
      }
    }
  }
})

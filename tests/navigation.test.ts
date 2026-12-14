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
    // Leaving the gap between a planter and a desk requires a diagonal first step.
    ...[-1, 1].map((sign) => [
      { x: sign * 5.41, z: 3.17 },
      { x: sign * 5.85, z: 2.25 },
    ]),
    // The outer grid line must pass between the window bench and the wall.
    [
      { x: 15.65, z: -8.62 },
      { x: 15.2, z: -7.85 },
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

test('執務机の当たり判定の境界上を歩けるが、内側へ1cm入ると通れない', () => {
  for (const sign of [-1, 1]) {
    const side = { x: sign * 6.94, z: 5.3 }
    expect(clear(side, { ...side, z: 5.4 })).toBe(true)
    expect(clear(side, { ...side, x: sign * 6.93 })).toBe(false)
  }
  const front = { x: 4.4, z: 3.235 }
  expect(clear(front, { ...front, x: 4.5 })).toBe(true)
  expect(clear(front, { ...front, z: 3.245 })).toBe(false)
})

test('机の角に斜めに接する経路は避け、1 cm 外側なら直進する', () => {
  const start = { x: -1.46, z: -2.24 }
  const corner = { x: -1.66, z: -2.03 }
  expect(clear(start, corner)).toBe(false)
  expect(clear(start, { ...corner, x: -1.65 })).toBe(true)
  const end = { x: 10.67, z: -0.74 }
  expect(route({ x: 13.12, z: 1.7 }, end)).toEqual([end])
})

test('家具のすき間では斜めの一歩を使い、不要な遠回りを避ける', () => {
  const cases = [
    { start: { x: -6.99, z: 3.9 }, end: { x: -6.81, z: 3.07 }, max: 1 },
    { start: { x: -11.53, z: -2.88 }, end: { x: -11.94, z: -1.44 }, max: 1.65 },
    { start: { x: -14.87, z: 1.67 }, end: { x: -12.42, z: -0.05 }, max: 10 },
  ]
  for (const { start, end, max } of cases) {
    const path = route(start, end)
    expect(path.at(-1)).toEqual(end)
    let previous = start
    let length = 0
    for (const point of path) {
      expect(clear(previous, point)).toBe(true)
      length += Math.hypot(point.x - previous.x, point.z - previous.z)
      previous = point
    }
    expect(length).toBeLessThan(max)
  }
})

test('家具の内側をクリックしても全フロアの探索を開始しない', () => {
  let reads = 0
  const target = {
    get x() {
      reads++
      return coffeeTableX
    },
    z: 0.2,
  }
  expect(route(spawn, target)).toEqual([])
  // Check the amount of work without timing the machine running CI.
  expect(reads).toBeLessThan(10)
})

import { expect, test } from 'bun:test'
import { canWalk, coffeeTableX, spawn, floorHeight } from '../src/layout'
import { route, clear } from '../src/navigation'
import { seats, seatById, seatedPosition, standingPosition } from '../src/seats'

test('全45席に歩いて往復でき、通常移動では座面に入れない', () => {
  expect(seats).toHaveLength(45)
  expect(new Set(seats.map((s) => s.id)).size).toBe(seats.length)
  expect(new Set(seats.map((s) => [s.x, s.z].join(','))).size).toBe(seats.length)
  for (const seat of seats) {
    const { x, z, exit } = seat
    expect(seatById(seat.id)).toBe(seat)
    expect(canWalk(x, z)).toBe(false)
    expect(canWalk(exit.x, exit.z)).toBe(true)
    expect(floorHeight(x, z)).toBe(floorHeight(exit.x, exit.z))
    expect(standingPosition(seatedPosition(seat))).toEqual(exit)
    for (const [start, end] of [
      [spawn, exit],
      [exit, spawn],
    ]) {
      const path = route(start, end)
      expect(path.at(-1)).toEqual(end)
      for (const [i, point] of path.entries())
        expect(clear(i ? path[i - 1] : start, point)).toBe(true)
    }
  }
})

test('机の角を数センチだけ横切る近道でも、往復ともに迂回する', () => {
  const edge = { x: coffeeTableX, z: 1.55 }
  expect(canWalk(edge.x, edge.z)).toBe(true)
  expect(clear(edge, { ...edge, z: 1.75 })).toBe(true)
  expect(clear(edge, { ...edge, z: 1.54 })).toBe(false)
  const start = { x: -1.75, z: 3.5 }
  const end = seatById('desk-0-1-1')!.exit
  for (const [a, b] of [
    [start, end],
    [end, start],
  ]) {
    expect(canWalk(a.x, a.z)).toBe(true)
    expect(clear(a, b)).toBe(false)
    const path = route(a, b)
    expect(path.length).toBeGreaterThan(1)
    expect(path.at(-1)).toEqual(b)
    let from = a
    for (const to of path) {
      const n = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 0.005)
      for (let i = 0; i < n; i++) {
        const t = i / n
        expect(canWalk(from.x + t * (to.x - from.x), from.z + t * (to.z - from.z))).toBe(true)
      }
      from = to
    }
  }
})

test('壁際や机と植木鉢の隙間からでも座席へ歩ける', () => {
  for (const sign of [-1, 1]) {
    for (const start of [
      { x: sign * 15.64, z: -9.6 },
      { x: sign * 12.9, z: -9.7 },
      { x: sign * 14.73, z: 9.65 },
      { x: sign * 5.41, z: 3.17 },
    ]) {
      expect(canWalk(start.x, start.z)).toBe(true)
      const end = seatById('cafe-1')!.exit
      for (const [a, b] of [
        [start, end],
        [end, start],
      ]) {
        const path = route(a, b)
        expect(path.at(-1)).toEqual(b)
        for (const [i, point] of path.entries())
          expect(clear(i ? path[i - 1] : a, point)).toBe(true)
      }
    }
  }
})

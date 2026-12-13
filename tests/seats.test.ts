import { expect, test } from 'bun:test'
import { canWalk, spawn, floorHeight } from '../src/layout'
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

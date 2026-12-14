import { expect, test } from 'bun:test'
import { canWalk, spawn } from '../src/layout'
import { approachPlayer, placePlayer } from '../src/room-policy'

test('fifty clients joining together land on separate walkable spots', () => {
  const occupied: (typeof spawn)[] = []
  for (let i = 0; i < 50; i++) {
    const p = placePlayer(spawn, occupied)
    expect(canWalk(p.x, p.z)).toBe(true)
    expect(occupied.every((other) => Math.hypot(other.x - p.x, other.z - p.z) >= 1.1)).toBe(true)
    occupied.push(p)
  }
  expect(occupied[0]).toEqual(spawn)
  // The empty central aisle has room for eight neighbours on the first ring.
  for (const point of occupied.slice(1, 9)) {
    expect(Math.hypot(point.x - spawn.x, point.z - spawn.z)).toBeCloseTo(1.55)
  }
})

test('入室時は1.1 mの間隔を許可し、塞がっていれば近くから順に空き場所を探す', () => {
  expect(placePlayer(spawn, [{ x: 1.1, z: 1 }])).toEqual(spawn)
  const east = { x: 1.55, z: 1 }
  expect(placePlayer(spawn, [spawn])).toEqual(east)
  const next = placePlayer(spawn, [spawn, east])
  expect(next.x).toBeCloseTo(1.55 / Math.SQRT2)
  expect(next.z).toBeCloseTo(1 + 1.55 / Math.SQRT2)
  expect(placePlayer({ x: 100, z: 100 }, [])).toEqual(spawn)
})

test('ノックは呼び出し元から 1.25 m、2 m、2.75 m の順で空きを探し、満員なら移動しない', () => {
  const center = { x: 0, z: 0 }
  const crowded = [center]
  for (const radius of [1.25, 2, 2.75]) {
    const next = approachPlayer(center, crowded)!
    expect(canWalk(next.x, next.z)).toBe(true)
    expect(Math.hypot(next.x, next.z)).toBeCloseTo(radius)
    expect(crowded.every((p) => Math.hypot(p.x - next.x, p.z - next.z) >= 1.1)).toBe(true)
    // Cover this ring without blocking the next ring completely.
    for (let i = 0; i < 12; i++) {
      const angle = (i * Math.PI) / 6
      crowded.push({ x: (radius - 0.5) * Math.cos(angle), z: (radius - 0.5) * Math.sin(angle) })
    }
  }
  expect(approachPlayer(center, crowded)).toBeUndefined()
})

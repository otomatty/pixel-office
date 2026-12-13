import { islands } from './layout'
import type { Position } from './types'

export type Point = { x: number; z: number }
export type Seat = Position & {
  id: string
  kind: 'chair' | 'stool' | 'sofa' | 'bench'
  height: number
  exit: Point
}

// The same layout drives the furniture, picking, pathfinding and room authority.
// x/z mark the hips. The exit is on the walkable side of the furniture.
function chair(id: string, x: number, z: number, side: number, color: string) {
  const exit = { x, z: z + side * 0.88 }
  return {
    id,
    kind: 'chair' as const,
    x,
    z,
    dir: side > 0 ? Math.PI : 0,
    height: 0.59,
    exit,
    side,
    color,
  }
}

const sides = [-1, 1]
const places = [-1, 0, 1]

export const desks = islands.map((desk, index) => ({
  ...desk,
  rows: sides.map((side) => ({
    side,
    chairs: Array.from({ length: desk.seatsPerSide }, (_, i) => {
      const x = desk.x + (desk.width / desk.seatsPerSide) * (i + 0.5 - desk.seatsPerSide / 2)
      const seat = chair(
        `desk-${index}-${side}-${i}`,
        x,
        desk.z + side * 1.27,
        side,
        i === 1 ? '#63b2cd' : '#508ac1',
      )
      // The outer seats by the entry have a planter directly behind them.
      if (desk.z > 0 && side < 0 && Math.abs(x) > 5) seat.exit.x -= Math.sign(x) * 0.3
      return seat
    }),
  })),
}))
export const cafeChairs = sides.map((side) =>
  chair('cafe-' + side, 9.45, 1.5 + side * 1.119, side, '#55b6a4'),
)
export const meeting = { x: 12.2, z: 5.6 }
export const meetingRows = sides.map((side) => ({
  side,
  chairs: places.map((i) =>
    chair(
      `meeting-${side}-${i}`,
      meeting.x + i * 1.29,
      meeting.z + side * 1.16,
      side,
      i === 0 ? '#57c8b9' : '#339798',
    ),
  ),
}))
export const stools = [-1.35, 0.02].map((z, i): Seat => ({
  id: 'stool-' + i,
  kind: 'stool',
  x: 12.72,
  z,
  dir: Math.PI / 2,
  height: 0.745,
  exit: { x: 11.92, z },
}))

export const sofas = [
  { x: -10.87, z: 0.2, north: false, color: '#f28958', shade: '#d65b4e' },
  { x: -9.7, z: 3.85, north: true, color: '#ff9660', shade: '#ce6050' },
  { x: -9.7, z: -5.6, north: true, color: '#ef8b58', shade: '#cf6152' },
].map(({ x, z, north, color, shade }, index) => ({
  x,
  z,
  north,
  color,
  shade,
  cushions: places.map((i): Seat => ({
    id: `sofa-${index}-${i}`,
    kind: 'sofa',
    height: 0.8045,
    x: x + (north ? i : 0.31),
    z: z + (north ? -0.31 : i),
    dir: north ? Math.PI : Math.PI / 2,
    exit: north ? { x: x + i, z: z - 1.14 } : { x: -9.75, z: z + i },
  })),
}))
export const benches = sides.map((side) => ({
  side,
  x: side * 13.5,
  cushions: places.map((i): Seat => {
    const x = side * 13.5 + i * 0.97 - side * 0.23
    return {
      id: `window-${side}-${i}`,
      kind: 'bench',
      x,
      z: -8.62,
      dir: 0,
      height: 0.762,
      exit: { x, z: -7.875 },
    }
  }),
}))

export const seats: Seat[] = [
  ...desks.flatMap((d) => d.rows.flatMap((r) => r.chairs)),
  ...cafeChairs,
  ...meetingRows.flatMap((r) => r.chairs),
  ...stools,
  ...sofas.flatMap((s) => s.cushions),
  ...benches.flatMap((b) => b.cushions),
]
const byId = new Map(seats.map((s) => [s.id, s]))
export function seatById(id?: string | null) {
  return id ? byId.get(id) : undefined
}

export function seatedPosition({ id, x, z, dir }: Seat) {
  return { seat: id, x, z, dir }
}

// A seat is held by a live socket only. Save the safe exit for the next visit.
export function standingPosition(player: Point & { seat?: string | null }): Point {
  return seatById(player.seat)?.exit ?? player
}

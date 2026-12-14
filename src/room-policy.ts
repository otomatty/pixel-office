import { canWalk, spawn } from './layout'
import type { Point } from './seats'

// The picker and the room must agree on the accepted emoji.
export const reactions = ['👋', '👍', '❤️', '👏', '🎉', '☕', '😂', '💡']

function free({ x, z }: Point, occupied: Point[]) {
  return canWalk(x, z) && occupied.every((p) => Math.hypot(p.x - x, p.z - z) >= 1.1)
}

function around(center: Point, occupied: Point[], radius: number, steps: number) {
  for (let i = 0; i < steps; i++) {
    const angle = (i * Math.PI * 2) / steps
    const point = { x: center.x + Math.cos(angle) * radius, z: center.z + Math.sin(angle) * radius }
    if (free(point, occupied)) return point
  }
}

// Several browsers may finish /session before any socket connects.
// Decide on the server at connection time and only copy the coordinates.
export function placePlayer(preferred: Point, occupied: Point[]) {
  if (free(preferred, occupied)) return { x: preferred.x, z: preferred.z }
  for (let ring = 1; ring <= 16; ring++) {
    const point = around(preferred, occupied, ring * 1.55, ring * 8)
    if (point) return point
  }
  return spawn
}

// A knock must take us close to the caller, or leave us in place.
export function approachPlayer(caller: Point, occupied: Point[]) {
  for (const radius of [1.25, 2, 2.75]) {
    const point = around(caller, occupied, radius, 12)
    if (point) return point
  }
}

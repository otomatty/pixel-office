import { canWalk, halfDepth, halfWidth, insideOffice, obstacles, playerRadius } from './layout'
import type { Point } from './seats'

// Test the entire segment against the same padded rectangles as canWalk.
// The separating axes are X, Z and the segment normal. Point samples can
// miss a clipped corner even when taken just a few centimetres apart.
export function clear(a: Point, b: Point) {
  if (!insideOffice(a.x, a.z) || !insideOffice(b.x, b.z)) return false
  const dx = b.x - a.x,
    dz = b.z - a.z
  const minX = Math.min(a.x, b.x),
    maxX = Math.max(a.x, b.x)
  const minZ = Math.min(a.z, b.z),
    maxZ = Math.max(a.z, b.z)
  const width = Math.abs(dx),
    depth = Math.abs(dz)
  for (const box of obstacles) {
    // Use the same subtraction as canWalk so a player exactly on the
    // clearance boundary can always move away from the furniture.
    if (
      minX - box.x >= box.halfX ||
      box.x - maxX >= box.halfX ||
      minZ - box.z >= box.halfZ ||
      box.z - maxZ >= box.halfZ
    )
      continue
    const distance = Math.abs((box.x - a.x) * dz - (box.z - a.z) * dx)
    if (distance <= box.halfX * depth + box.halfZ * width) return false
  }
  return true
}

export function route(start: Point, end: Point): Point[] {
  if (!canWalk(end.x, end.z)) return []
  if (clear(start, end)) return [end]
  // Flood fill on a quarter-metre grid, then shortcut visible waypoints.
  const width = 8 * halfWidth
  const size = width * 8 * halfDepth
  // Keep the outer grid line just inside the wall. The regular 25 cm
  // line is outside the walkable floor and the 50 cm line can hit a bench.
  const axis = (cell: number, half: number) => {
    const value = cell / 4 - half
    return Math.abs(value) === half - 0.25 ? Math.sign(value) * (half - playerRadius - 0.01) : value
  }
  const point = (index: number) => ({
    x: axis(index % width, halfWidth),
    z: axis(Math.floor(index / width), halfDepth),
  })
  const index =
    Math.round((start.z + halfDepth) * 4) * width + Math.round((start.x + halfWidth) * 4)
  const previous = new Int32Array(size).fill(-1)
  previous[index] = index
  const queue = [index]
  // A player can be between grid points, with the nearest row and column
  // both inside furniture. Also try the diagonals when leaving that point.
  const steps = [1, -1, width, -width]
  const initial = [...steps, width + 1, width - 1, -width + 1, -width - 1]
  for (let head = 0; head < queue.length; head++) {
    let current = queue[head]
    const from = head === 0 ? start : point(current)
    if (Math.hypot(end.x - from.x, end.z - from.z) < 0.4 && clear(from, end)) {
      const path = [end]
      while (current !== index) {
        const parent = previous[current]
        if (!clear(parent === index ? start : point(parent), path[0])) path.unshift(point(current))
        current = parent
      }
      return path
    }
    for (const step of head === 0 ? initial : steps) {
      const next = current + step
      if (previous[next] !== -1 || !clear(from, point(next))) continue
      previous[next] = current
      queue.push(next)
    }
  }
  return []
}

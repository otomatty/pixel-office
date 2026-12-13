import { canWalk, halfDepth, halfWidth } from './layout'
import type { Point } from './seats'

const lerp = (a: number, b: number, t: number) => a * (1 - t) + b * t

// The keyboard and point-and-click routes share the same padded collision map.
// Sample short segments too, so a low frame rate can't skip through a desk.
export function clear(a: Point, b: Point) {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.075))
  for (let i = 1; i <= n; i++) {
    if (!canWalk(lerp(a.x, b.x, i / n), lerp(a.z, b.z, i / n))) return false
  }
  return true
}

export function route(start: Point, end: Point): Point[] {
  if (!canWalk(end.x, end.z)) return []
  if (clear(start, end)) return [end]
  // Flood fill on a quarter-metre grid, then shortcut visible waypoints.
  const width = 8 * halfWidth
  const size = width * 8 * halfDepth
  const point = (index: number) => ({
    x: (index % width) / 4 - halfWidth,
    z: Math.floor(index / width) / 4 - halfDepth,
  })
  const index =
    Math.round((start.z + halfDepth) * 4) * width + Math.round((start.x + halfWidth) * 4)
  const previous = new Int32Array(size).fill(-1)
  previous[index] = index
  const queue = [index]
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
    for (const next of [current + 1, current - 1, current + width, current - width]) {
      if (previous[next] !== -1 || !clear(from, point(next))) continue
      previous[next] = current
      queue.push(next)
    }
  }
  return []
}

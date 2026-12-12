/** Metres. The positive Z axis points towards the entrance. */
export const halfWidth = 12
export const halfDepth = 8
export const spawn = { x: 0, z: 1 }
export const coworkers = [
  { x: -4.2, z: 0.9 },
  { x: 4.8, z: -0.6 },
  { x: -1.2, z: -4.5 },
  { x: -8.15, z: 1.8 },
  { x: 7.65, z: -3.2 },
]

export const islands = [-4.4, 4.4].flatMap((x) => [
  { x, z: -3.4, seatsPerSide: 3, width: 5.1 },
  { x, z: 4.1, seatsPerSide: 2, width: 4.5 },
])

export const plants = [
  [-7.75, -6.85],
  [7.75, -6.85],
  [-1.6, -6.9],
  [1.6, -6.9],
  [-6.9, 2.5],
  [6.9, 2.5],
  [-2.2, 6.95],
  [2.2, 6.95],
  [-10.8, -2.15],
  [10.8, 1.8],
  [-10.7, 6.95],
  [10.7, 7],
]

type Footprint = [x: number, z: number, width: number, depth: number]

const furniture: Footprint[] = [
  ...islands.map(({ x, z, width }): Footprint => [x, z, width, 3.55]),
  ...plants.map(([x, z]): Footprint => [x, z, 0.7, 0.7]),
  [0, -7.45, 3.2, 1],
  [-9.8, -7.4, 3.25, 1],
  [9.8, -7.4, 3.25, 1],
  [-10.85, 0.2, 1.35, 3.65],
  [-9, 0.2, 1.05, 2.1],
  [-9.7, 3.85, 3.4, 1.4],
  [10.9, -1.65, 1.7, 5.05],
  [10.02, -0.66, 0.68, 2.05],
  [9.45, 4.5, 2.6, 2.6],
]

export function canWalk(x: number, z: number) {
  const radius = 0.29
  return (
    Number.isFinite(x) &&
    Number.isFinite(z) &&
    Math.abs(x) < halfWidth - radius &&
    Math.abs(z) < halfDepth - radius &&
    !furniture.some(
      ([mx, mz, w, d]) => Math.abs(x - mx) < w / 2 + radius && Math.abs(z - mz) < d / 2 + radius,
    )
  )
}

/** Metres. The positive Z axis points towards the entrance. */
export const halfWidth = 16
export const halfDepth = 10
// Each tread wraps around the back and sides of the central aisle.
export const stepRise = 0.18
export const steps = [
  { halfSpan: 6.76, rear: -1.04 },
  { halfSpan: 7.1, rear: -1.51 },
  { halfSpan: 7.44, rear: -1.98 },
]
export const upperLevel = steps.length * stepRise

export function floorHeight(x: number, z: number) {
  const level = steps.findIndex(({ halfSpan, rear }) => Math.abs(x) < halfSpan && z > rear)
  return level === -1 ? upperLevel : level * stepRise
}

export const entrance = { x: 0, z: halfDepth - 1.4 }
export const spawn = { x: 0, z: 1 }
export const coworkers = [
  { x: -1.97, z: 1.7 },
  { x: 5.12, z: -1.15 },
  { x: -1.2, z: -5.3 },
  { x: -7.85, z: -4.45 },
  { x: 7.65, z: -3.2 },
]

export const islands = [-4.4, 4.4].flatMap((x) => [
  { x, z: -4.2, seatsPerSide: 3, width: 5.1 },
  { x, z: 5.3, seatsPerSide: 2, width: 4.5 },
])

export const plants = [
  [-7.75, -8.85],
  [7.75, -8.85],
  [-1.6, -8.9],
  [1.6, -8.9],
  [-6.12, 3.03],
  [6.12, 3.03],
  [-2.2, 8.95],
  [2.2, 8.95],
  [-10.8, -2.15],
  [14.3, 1.8],
  [-10.7, 6.95],
  [8.35, 7.6],
  [15.1, 8.9],
  [-15.1, 8.9],
  [-14.85, -4.9],
  [14.85, -5.1],
  [-12.7, 4.1],
]

type Footprint = [x: number, z: number, width: number, depth: number]

export const coffeeTableX = -8.76

const furniture: Footprint[] = [
  ...islands.map(({ x, z, width }): Footprint => [x, z, width, 3.55]),
  ...plants.map(([x, z]): Footprint => [x, z, 0.7, 0.7]),
  [0, -9.45, 3.2, 1],
  [-9.8, -9.4, 3.25, 1],
  [9.8, -9.4, 3.25, 1],
  [-10.85, 0.2, 1.35, 3.65],
  [coffeeTableX, 0.2, 1.05, 2.12],
  [-9.7, 3.85, 3.4, 1.4],
  [13.85, -1.65, 1.7, 5.05],
  [12.72, -0.66, 0.68, 2.05],
  [9.45, 1.5, 1.89, 3.14],
  [12.2, 5.6, 4, 3.2],
  [-13.5, -8.85, 3.5, 1.08],
  [13.5, -8.85, 3.5, 1.08],
  [-13.5, -7, 2.1, 0.8],
  [-13.6, 0.1, 0.85, 6.5],
  [-9.7, -5.6, 3.55, 1.42],
  [-10.2, 7.9, 3.6, 0.75],
]

export const playerRadius = 0.29
export const obstacles = furniture.map(([x, z, width, depth]) => ({
  x,
  z,
  halfX: width / 2 + playerRadius,
  halfZ: depth / 2 + playerRadius,
}))

export function insideOffice(x: number, z: number) {
  return (
    Number.isFinite(x) &&
    Number.isFinite(z) &&
    Math.abs(x) < halfWidth - playerRadius &&
    Math.abs(z) < halfDepth - playerRadius
  )
}

export function canWalk(x: number, z: number) {
  return (
    insideOffice(x, z) &&
    !obstacles.some((box) => Math.abs(x - box.x) < box.halfX && Math.abs(z - box.z) < box.halfZ)
  )
}

// Distances from each wall's centre and height above the upper floor.
export const sconces = { side: 5.65, entrance: [4.87, 13.6], height: 2.93 } as const

// Wall centres, with local +Z facing the room.
export const walls = [
  { name: 'north', x: 0, z: -halfDepth, yaw: 0, width: halfWidth * 2 },
  { name: 'south', x: 0, z: halfDepth, yaw: Math.PI, width: halfWidth * 2 },
  { name: 'west', x: -halfWidth, z: 0, yaw: Math.PI / 2, width: halfDepth * 2 },
  { name: 'east', x: halfWidth, z: 0, yaw: -Math.PI / 2, width: halfDepth * 2 },
] as const

export type Wall = (typeof walls)[number]

export function wallVisible(wall: Wall, eye: { x: number; z: number }) {
  // Cull the whole assembly once the eye crosses the inside edge of its trim.
  return wall.x
    ? (wall.x - eye.x) * Math.sign(wall.x) > 0.46
    : (wall.z - eye.z) * Math.sign(wall.z) > 0.46
}

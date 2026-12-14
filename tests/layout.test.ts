import { expect, test } from 'bun:test'
import { angle, CameraOrbit, cameraYaw, quarterTurn } from '../src/camera'
import {
  canWalk,
  coworkers,
  entrance,
  halfDepth,
  halfWidth,
  islands,
  spawn,
  floorHeight,
  steps,
  stepRise,
  upperLevel,
  walls,
  wallVisible,
} from '../src/layout'

test('32 × 20 m のフロアに収まり、入口と初期位置に立てる', () => {
  expect([halfWidth * 2, halfDepth * 2]).toEqual([32, 20])
  expect(entrance).toEqual({ x: 0, z: 8.6 })
  for (const { x, z } of [spawn, entrance, ...coworkers]) {
    expect(canWalk(x, z)).toBe(true)
  }
  for (const sign of [-1, 1]) {
    expect(canWalk(sign * halfWidth, 0)).toBe(false)
    expect(canWalk(0, sign * halfDepth)).toBe(false)
    expect(canWalk(sign * (halfWidth + 1), 0)).toBe(false)
    expect(canWalk(0, sign * (halfDepth + 1))).toBe(false)
  }
})

test('執務机の両側に合計20席あり、机は通り抜けられない', () => {
  expect(islands.reduce((sum, desk) => sum + 2 * desk.seatsPerSide, 0)).toBe(20)
  for (const { x, z, width } of islands) {
    for (const offset of [-width / 3, 0, width / 3]) {
      expect(canWalk(x + offset, z)).toBe(false)
    }
  }
})

test('初期位置から全方向の外周、入口、ラウンジとカフェ、広い空き地へ歩ける', () => {
  // Use the same 25 cm grid as click-to-walk. No diagonal shortcuts through furniture.
  const scale = 4
  const width = 2 * halfWidth * scale + 1
  const height = 2 * halfDepth * scale + 1
  const at = (x: number, z: number) =>
    Math.round((z + halfDepth) * scale) * width + Math.round((x + halfWidth) * scale)
  const cells = Array.from({ length: width * height }, (_, i) => ({
    x: (i % width) / scale - halfWidth,
    z: Math.floor(i / width) / scale - halfDepth,
  }))
  const free = cells.map(({ x, z }) => canWalk(x, z))
  const start = at(spawn.x, spawn.z)
  expect(free[start]).toBe(true)
  const reached = new Set([start])
  for (const i of reached) {
    for (const neighbor of [i - 1, i + 1, i - width, i + width]) {
      if (free[neighbor]) reached.add(neighbor)
    }
  }
  expect(reached.has(at(entrance.x, entrance.z))).toBe(true)
  const floor = Array.from(reached, (i) => cells[i])
  for (const sign of [-1, 1]) {
    expect(floor.some(({ x }) => sign * x >= halfWidth - 1)).toBe(true)
    expect(floor.some(({ z }) => sign * z >= halfDepth - 1)).toBe(true)
    expect(floor.some(({ x, z }) => sign * x >= halfWidth - 5 && Math.abs(z) <= 3)).toBe(true)
  }

  // Ignore tiny gaps between props. Any unobstructed 2 m square must be connected.
  for (let i = 0; i < cells.length; i++) {
    if (!free[i] || reached.has(i)) continue
    const { x, z } = cells[i]
    let open = true
    for (let dz = -scale; dz <= scale && open; dz++) {
      for (let dx = -scale; dx <= scale; dx++) {
        if (!free[i + dz * width + dx]) {
          open = false
          break
        }
      }
    }
    expect(open, `Isolated floor at (${x}, ${z})`).toBe(false)
  }
})

test('中央から奥と両側に三段で上がり、角でも高さは重複しない', () => {
  expect(floorHeight(spawn.x, spawn.z)).toBe(0)
  expect(floorHeight(entrance.x, entrance.z)).toBe(0)
  expect(upperLevel).toBeCloseTo(0.54)
  for (const [i, { halfSpan, rear }] of steps.entries()) {
    expect(canWalk(0, rear)).toBe(true)
    expect(floorHeight(0, rear + 0.01)).toBeCloseTo(i * stepRise)
    expect(floorHeight(0, rear)).toBeCloseTo((i + 1) * stepRise)
    for (const s of [-1, 1]) {
      expect(canWalk(s * halfSpan, 1)).toBe(true)
      expect(floorHeight(s * (halfSpan - 0.01), 1)).toBeCloseTo(i * stepRise)
      expect(floorHeight(s * halfSpan, 1)).toBeCloseTo((i + 1) * stepRise)
      expect(floorHeight(s * halfSpan, rear)).toBeCloseTo((i + 1) * stepRise)
    }
  }
  for (const { x, z, width } of islands) {
    for (const s of [-1, 1])
      for (const end of [-1, 1]) {
        expect(floorHeight(x + (s * width) / 2, z + end * 1.775)).toBe(floorHeight(x, z))
      }
  }
})

test('カメラの4方向と回転途中で視線の手前にある一面または二面だけを隠す', () => {
  const hidden = (x: number, z: number) =>
    walls.filter((wall) => !wallVisible(wall, { x, z })).map((wall) => wall.name)
  const radius = 27 * Math.cos(Math.PI / 12)
  const expected: ReturnType<typeof hidden>[] = [
    ['south'],
    ['south', 'east'],
    ['east'],
    ['north', 'east'],
    ['north'],
    ['north', 'west'],
    ['west'],
    ['south', 'west'],
  ]
  expected.forEach((names, i) => {
    const yaw = (i * Math.PI) / 4
    expect(hidden(spawn.x + radius * Math.sin(yaw), spawn.z + radius * Math.cos(yaw))).toEqual(
      names,
    )
  })
  expect(hidden(0, 0)).toEqual([])
  expect(hidden(halfWidth - 0.2, -halfDepth + 0.1)).toEqual(['north', 'east'])
})

test('保存されている角度を最も近い4方向に揃え、左右4回の回転で元に戻る', () => {
  const headings = [0, quarterTurn, Math.PI, -quarterTurn]
  for (const [i, yaw] of headings.entries()) {
    for (const offset of [-0.74, 0.0, 0.74]) {
      for (const cycle of [-8, -1, 0, 1, 10]) {
        expect(cameraYaw(yaw + offset + cycle * 4 * quarterTurn)).toBe(yaw)
      }
    }
    expect(cameraYaw(yaw + quarterTurn)).toBe(headings[(i + 1) % 4])
    expect(cameraYaw(yaw - quarterTurn)).toBe(headings[(i + 3) % 4])
  }
})

test('回転中に連続で押しても指定した方向のまま1周し、リセットで回転を中止する', () => {
  for (const direction of [-1, 1] as const) {
    const orbit = new CameraOrbit(Math.PI)
    let heading = orbit.yaw
    for (let i = 0; i < 4; i++) heading = orbit.turn(direction)
    let total = 0
    for (let frame = 0; frame < 100; frame++) {
      const previous = orbit.yaw
      const moving = orbit.advance(heading, 0.36)
      const step = direction * angle(orbit.yaw - previous)
      expect(step).toBeGreaterThanOrEqual(-1e-10)
      expect(step).toBeLessThanOrEqual(quarterTurn + 1e-10)
      total += step
      if (!moving) break
    }
    expect(total).toBeCloseTo(2 * Math.PI, 8)
    expect(orbit.yaw).toBe(Math.PI)
    for (let i = 0; i < 4; i++) orbit.turn(direction)
    orbit.reset(Math.PI)
    expect(orbit.advance(Math.PI, 0.36)).toBe(false)
  }
})

test('回転中に保存済みの向きが復元されたら最短の向きへ滑らかに戻る', () => {
  const orbit = new CameraOrbit(quarterTurn)
  const target = orbit.turn(1)
  expect(orbit.advance(target, 0.5)).toBe(true)
  expect(orbit.yaw).toBeCloseTo(1.5 * quarterTurn)
  expect(orbit.advance(quarterTurn, 0.5)).toBe(true)
  expect(orbit.yaw).toBeCloseTo(1.25 * quarterTurn)
})

test('残りの回転が 0.001 ラジアン未満になった時点で補間を終える', () => {
  for (const direction of [-1, 1]) {
    const orbit = new CameraOrbit(0)
    orbit.yaw = direction * 0.001
    expect(orbit.advance(0, 0.5)).toBe(true)
    expect(orbit.yaw).toBe(direction * 0.0005)
    expect(orbit.advance(0, 0.5)).toBe(false)
    expect(orbit.yaw).toBe(0)
  }
})

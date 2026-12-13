import { expect, test } from 'bun:test'
import { lightAt } from '../src/lighting'

test('朝と夕方は影が逆方向に伸び、正午は短くなる', () => {
  const morning = lightAt(7 * 60)
  const noon = lightAt(12 * 60)
  const evening = lightAt(17 * 60)
  expect(morning.dx).toBeLessThan(0)
  expect(noon.dx).toBe(0)
  expect(evening.dx).toBeGreaterThan(0)
  for (const low of [morning, evening]) {
    expect(low.dz).toBeGreaterThan(noon.dz)
    expect(low.warmth).toBeGreaterThan(noon.warmth)
  }
  expect(noon.sun).toBe(1)
  expect(evening.warmth).toBeGreaterThan(morning.warmth)
})

test('日没前に影の長さを保って日差しが弱まり、深夜は照明が安定する', () => {
  const early = lightAt(17 * 60)
  const late = lightAt(18 * 60)
  expect(late.sun).toBeLessThan(early.sun)
  expect(late.sun).toBeGreaterThan(0)
  expect(late.dz).toBeGreaterThan(early.dz)
  const night = lightAt(21 * 60)
  expect(night).toMatchObject({ sun: 0, day: 0, warmth: 0, dx: 0 })
  expect(lightAt(23 * 60 + 59)).toEqual(lightAt(0))
  expect(lightAt(5 * 60 + 45).day).toBeGreaterThan(night.day)
})

test('1日を通して投影方向と光量は連続し、ゼロ除算が起きない', () => {
  let previous = lightAt(0)
  for (let minute = 1; minute < 1440; minute++) {
    const light = lightAt(minute)
    for (const level of [light.day, light.sun, light.warmth]) {
      expect(level >= 0 && level <= 1).toBe(true)
    }
    expect(Math.abs(light.day - previous.day)).toBeLessThan(0.02)
    expect(Math.abs(light.sun - previous.sun)).toBeLessThan(0.02)
    expect(light.dz).toBeGreaterThan(0)
    expect(Math.abs(light.dx - previous.dx)).toBeLessThan(0.1)
    expect(Math.abs(light.dz - previous.dz)).toBeLessThan(0.1)
    previous = light
  }
})

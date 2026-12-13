import { expect, test } from '@playwright/test'
import { NearestFilter } from 'three'
import { halfDepth, halfWidth } from '../src/layout'
import { density } from '../src/pixels'

test('床と家具でドットの密度が揃い、縦長の天板では木目も回転する', async ({ page }) => {
  await page.goto('/?ready')
  const result = await page.evaluate(
    async ([floorUrl, furnitureUrl]) => {
      const { floorPlan }: typeof import('../src/floor') = await import(floorUrl)
      const { furnitureAtlas }: typeof import('../src/furniture') = await import(furnitureUrl)
      const floor = floorPlan()
      const { map, face } = furnitureAtlas()
      const wood: number[] = [],
        rotated: number[] = [],
        cushion: number[] = []
      face(wood, 'wood', 2, 1)
      face(rotated, 'wood', 1, 2)
      face(cushion, 'fabric', 2, 1)
      const canvas = map.image as HTMLCanvasElement
      const ctx = canvas.getContext('2d')!
      function patch(uv: number[]) {
        const x = uv[0] * canvas.width,
          y = (1 - uv[1]) * canvas.height
        const width = (uv[2] - uv[0]) * canvas.width,
          height = (uv[1] - uv[5]) * canvas.height
        const bytes = ctx.getImageData(x, y, width, height).data
        return { width, height, tones: new Set(new Uint32Array(bytes.buffer)).size }
      }
      const { width, height } = floor.map!.image as HTMLCanvasElement
      const measurements = {
        width,
        height,
        filters: [map.magFilter, floor.map!.magFilter],
        wood,
        rotated,
        timber: patch(wood),
        cloth: patch(cushion),
      }
      floor.map!.dispose()
      floor.dispose()
      map.dispose()
      return measurements
    },
    ['/src/floor.ts', '/src/furniture.ts'],
  )
  expect(result.width).toBe(2 * halfWidth * density)
  expect(result.height).toBe(2 * halfDepth * density)
  expect(result.filters).toEqual([NearestFilter, NearestFilter])
  for (const surface of [result.timber, result.cloth]) {
    expect(surface.width).toBe(2 * density)
    expect(surface.height).toBe(density)
    expect(surface.tones).toBeGreaterThan(4)
  }
  const [left, top, right, , , , , bottom] = result.wood
  expect(result.rotated).toEqual([left, bottom, left, top, right, bottom, right, top])
})

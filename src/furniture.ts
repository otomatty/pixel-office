import * as THREE from 'three'
import { generator, paint } from './canvas'
import { density, grain } from './pixels'

export type Finish = 'wood' | 'fabric' | 'enamel' | 'metal' | 'leaf' | 'stone'

const base = '#dcdcdc'
const shade = '#a59ba9'
const glint = '#fff9ee'
const seam = '#847284'
// Most texels are neutral. Vertex colours supply the local colour of each object.
export const tintScale = 1 / new THREE.Color(base).r

function panel(
  ctx: CanvasRenderingContext2D,
  finish: Finish,
  w: number,
  h: number,
  rand: () => number,
) {
  function rect(x: number, y: number, width: number, height: number, c: string) {
    ctx.fillStyle = c
    ctx.fillRect(x, y, width, height)
  }
  const small = Math.min(w, h)
  if (finish === 'wood') {
    grain(ctx, 0, 0, w, h, rand, ['#957580', '#c5acaa', '#f5e9d9'])
    if (h >= 10) {
      // Thin joins between the boards of the larger tabletops.
      for (let y = 9; y < h - 3; y += 9) {
        rect(1, y, w - 2, 1, '#b69994')
        rect(1, y + 1, w - 2, 1, '#f1e2d1')
      }
    }
  } else if (finish === 'fabric') {
    // Staggered pairs of threads and a line of hand stitching inside the piping.
    for (let y = 2; y < h - 2; y++)
      for (let x = 2 + (y % 3); x < w - 2; x += 3) {
        rect(x, y, 1, 1, (x + y) % 4 === 0 ? '#f2e8d9' : '#c1bcc8')
      }
    if (small >= 10) {
      for (let x = 3; x < w - 3; x += 3) {
        rect(x, 2, 2, 1, glint)
        rect(x, h - 3, 2, 1, '#b9a7ae')
      }
      for (let y = 4; y < h - 4; y += 3) {
        rect(2, y, 1, 2, glint)
        rect(w - 3, y, 1, 2, shade)
      }
    }
  } else if (finish === 'leaf') {
    // A folded leaf, with little stair-step breaks in its edge.
    for (let i = 0; i < small; i++) {
      rect(i, h - i - 1, 1, 1, glint)
      if (i > 0) rect(i, h - i, 1, i, '#adaabd')
    }
    rect(0, 0, 1, 1, '#b4a8bf')
    return
  } else if (finish === 'stone') {
    for (let i = 0; i < (w * h) / 10; i++) {
      rect(
        Math.floor(rand() * (w - 1)),
        Math.floor(rand() * h),
        1 + Math.floor(rand() * 2),
        1,
        rand() < 0.56 ? '#bfb0b5' : glint,
      )
    }
  } else {
    // Glossy bands on ceramic glazes and brushed metal.
    rect(1, 1, 1, h - 2, glint)
    if (w >= 6) rect(w - 3, 1, 2, h - 2, '#b9b4c2')
    if (finish === 'enamel' && small >= 7) {
      rect(0, h - 4, w, 1, '#95818a')
      rect(0, h - 3, w, 1, '#ffe7be')
      for (let x = 2; x < w - 1; x += 4) rect(x, h - 5, 1, 1, '#a38888')
    }
  }
  // One pixel of bevel. Keep the dark stroke on the return edges.
  rect(0, 0, w, 1, glint)
  rect(0, h - 1, w, 1, finish === 'wood' ? '#9b7573' : shade)
  if (w >= 3) {
    rect(0, 0, 1, h - 1, '#f0e7e1')
    rect(w - 1, 0, 1, h, shade)
  }
  if (small >= 5) {
    rect(1, 1, Math.min(3, w - 2), 1, '#fff')
    rect(w - 2, h - 2, 2, 2, seam)
    rect(0, h - 1, 2, 1, seam)
  }
}

// Pack one patch per distinct finish and face size. Neutral gutters isolate
// neighbouring mip levels; solid details sample a single neutral texel.
export function furnitureAtlas() {
  const size = 1024,
    gutter = 4
  const ctx = paint(size, size)
  ctx.fillStyle = base
  ctx.fillRect(0, 0, size, size)
  const map = new THREE.CanvasTexture(ctx.canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.magFilter = THREE.NearestFilter
  const rand = generator()
  const regions = new Map<string, { x: number; y: number }>()
  let left = gutter,
    top = 16,
    row = 0
  function region(finish: Finish, w: number, h: number) {
    const key = finish + '-' + w + '-' + h
    const existing = regions.get(key)
    if (existing) return existing
    if (left + w + gutter > size) {
      left = gutter
      top += row + gutter * 2
      row = 0
    }
    if (top + h + gutter > size || w + gutter * 2 > size)
      throw new Error(`Furniture atlas overflow at ${key}`)
    const patch = { x: left, y: top }
    regions.set(key, patch)
    ctx.save()
    ctx.translate(left, top)
    panel(ctx, finish, w, h, rand)
    ctx.restore()
    left += w + gutter * 2
    row = Math.max(row, h)
    return patch
  }
  function face(uv: number[], finish: Finish | undefined, width: number, height: number) {
    // BoxGeometry uses top left, top right, bottom left, bottom right on every face.
    const turn = height > width && finish === 'wood'
    const w = Math.round((turn ? height : width) * density)
    const h = Math.round((turn ? width : height) * density)
    if (!finish || w < 2 || h < 2) {
      for (let i = 0; i < 4; i++) uv.push(8 / size, 1 - 8 / size)
      return
    }
    const { x, y } = region(finish, w, h)
    const u = x / size,
      v = 1 - y / size,
      right = (x + w) / size,
      bottom = 1 - (y + h) / size
    if (turn) uv.push(u, bottom, u, v, right, bottom, right, v)
    else uv.push(u, v, right, v, u, bottom, right, bottom)
  }
  return { map, face }
}

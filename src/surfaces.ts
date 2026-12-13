import materialsUrl from './assets/materials.webp'
import cityUrl from './assets/skyline.webp'
import { paint } from './canvas'

async function loadImage(url: string) {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

// This module is only imported with the 3D view. Decode once, before the
// first frame, so the office can stop drawing immediately when idle.
const [atlas, city] = await Promise.all([loadImage(materialsUrl), loadImage(cityUrl)])

function swatch(column: number, row: number, size: number) {
  const half = atlas.naturalWidth / 2
  const ctx = paint(size, size)
  // Inset each quadrant to avoid colour bleed at the atlas borders.
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(atlas, column * half + 3, row * half + 3, half - 6, half - 6, 0, 0, size, size)
  return ctx.canvas
}

export const boards = swatch(0, 0, 384)
export const wall = swatch(1, 0, 256)
export const rugs = { teal: swatch(0, 1, 256), rust: swatch(1, 1, 256) }

export { city }

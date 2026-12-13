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

// Only the upper-right brick swatch is needed. Timber and textiles use
// their own pixel grids, independent of the resolution of this image.
const half = atlas.naturalWidth / 2
const masonry = paint(256, 256)
masonry.imageSmoothingQuality = 'high'
masonry.drawImage(atlas, half + 3, 3, half - 6, half - 6, 0, 0, 256, 256)
export const wall = masonry.canvas
export { city }

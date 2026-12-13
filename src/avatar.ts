import spritesUrl from './assets/avatars.webp'
import type { Avatar } from './types'

export const choices: Record<keyof Avatar, string[]> = {
  base: ['男性', '女性'],
  body: [
    'ピーチ',
    'ピーチ・ふっくら',
    'ハニー',
    'ハニー・ふっくら',
    'シナモン',
    'シナモン・ふっくら',
    'カカオ',
    'カカオ・ふっくら',
  ],
  hair: [
    'ショート',
    'ロング',
    '金色の横分け',
    '藍色のボブ',
    'シルバー',
    'おだんご',
    'ツインテール',
    'ポニーテール',
  ],
  face: [
    'スマイル',
    'にっこり',
    '丸めがね',
    'きりっと',
    'そばかす',
    'スクエアめがね',
    'おやすみ',
    'ウインク',
  ],
  top: [
    '青いパーカー',
    'マスタード',
    '森のシャツ',
    '白いシャツ',
    'ジャケット',
    'サンセット',
    'ライラック',
    'ミント',
  ],
  bottom: [
    'デニム',
    'スラックス',
    'チノパン',
    '紺のスカート',
    'ハーフパンツ',
    '白いスカート',
    'カーゴ',
    'ブーツ',
  ],
}

// The atlas has four blocks of 12 columns, one per skin tone. Each outfit
// occupies one row (front, right, back, four poses each). Heads need just
// three views per hairstyle, so four hairstyles fit on a row.
const sprites = new Image()

export function loadAvatars() {
  sprites.src = spritesUrl
  return sprites.decode()
}

const width = 48
const height = 60

// Highlights, midtones and two shadow values matched to the four skin
// palettes in the sprite sheet.
const faceTones = [
  ['#fff0c8', '#f5b377', '#d17950', '#944433'],
  ['#ffdb9e', '#e29354', '#b55835', '#79372b'],
  ['#f8ad73', '#ba653d', '#92412c', '#622923'],
  ['#e28d62', '#8d432e', '#702f26', '#4b2021'],
]

function expression(ctx: CanvasRenderingContext2D, avatar: Avatar, direction: 0 | 1 | 3) {
  const { base, face, body, hair } = avatar
  const side = direction !== 0
  // The silver, bun and twin-tail profiles have a narrower face.
  const profileEye = hair >= 4 && hair <= 6 ? 28 : 29
  const [light, warm, shade, deep] = faceTones[body >> 1]
  const ink = '#211424'
  const dot = (color: string, x: number, y: number, w = 1, h = 1) => {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }

  // The bridge catches the light from above left, the jaw turns into shade.
  if (side) {
    dot(light, 31, 18)
    dot(warm, 31, 19)
    dot(shade, 26, 21)
    dot(warm, 27, 21, 2)
  } else {
    dot(light, 23, 18)
    dot(warm, 24, 18)
    dot(warm, 20, 20)
    dot(shade, 27, 20)
    dot(warm, 21, 21, 2)
    dot(warm, 25, 21, 2)
  }

  for (const x of side ? [profileEye] : [20, 26]) {
    const left = x === 20
    const outer = left ? x - 1 : x + 2
    const inner = left ? x + 2 : x - 1
    dot(shade, x - 1, 15, 4)
    dot(warm, outer, 16, 1, 2)
    dot(warm, x, 18, 2)
    // Keep the wink on the same eye when the profile sprite is mirrored.
    const wink = face === 7 && (direction === 3 || (!side && !left))
    if (face === 1 || face === 6 || wink) {
      if (face === 6) {
        dot(deep, x - 1, 17, 4)
        dot(ink, x, 17, 2)
      } else {
        dot(ink, x, 16, 2)
        dot(ink, outer, 17)
        dot(deep, inner, 17)
      }
    } else {
      dot(ink, x, 16, 2, 3)
      dot(base ? ink : deep, outer, 16)
      dot(light, inner, 17)
      dot('#744333', x + (left ? 0 : 1), 18)
      if (face === 3) {
        dot(ink, outer, 14)
        dot(ink, x, 15, 2)
      }
    }
    if (face === 4) {
      dot(deep, outer, 18)
      dot(deep, x, 19)
      dot(shade, x + 1, 19)
    }
    if (face === 2 || face === 5) {
      const rim = face === 2 ? '#63332e' : '#30334a'
      const inset = face === 2 ? 1 : 0
      const start = left ? 18 : x - 1
      dot(rim, start + inset, 15, 5 - 2 * inset)
      dot(rim, start + inset, 19, 5 - 2 * inset)
      dot(rim, start, 15 + inset, 1, 5 - 2 * inset)
      dot(rim, start + 4, 15 + inset, 1, 5 - 2 * inset)
      dot(light, start + 1, 16)
      if (!left) dot(rim, 23, 16, start - 23)
    }
  }
  const x = side ? profileEye : 23
  if (face === 1) {
    dot(deep, x, 20, 2)
    dot(shade, x, 21)
  } else if (face === 0 || face === 7) {
    dot(warm, x, 20)
    dot(face === 7 ? deep : shade, x + 1, 20)
  } else {
    dot(shade, x, 20, 2)
  }
}

export function drawAvatar(
  avatar: Avatar,
  direction: 0 | 1 | 2 | 3,
  frame: number,
): HTMLCanvasElement {
  const { base, body, hair, top, bottom } = avatar
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  if (direction === 3) {
    ctx.translate(width, 0)
    ctx.scale(-1, 1)
  }
  const view = direction === 3 ? 1 : direction
  const phase = frame % 4
  function layer(tile: number, row: number, extraWidth: number, y = 0) {
    const column = (body >> 1) * 12 + tile
    ctx.drawImage(
      sprites,
      column * width,
      row * height,
      width,
      height,
      -extraWidth,
      y,
      width + 2 * extraWidth,
      height,
    )
  }

  const pose = view * 4 + phase
  const fullness = (body % 2) * 3
  layer(pose, 10 + bottom, fullness - base)
  layer(pose, 2 + top, fullness - 2 * base)
  const bob = phase % 2
  layer((hair % 4) * 3 + view, Math.floor(hair / 4), 0, bob)
  if (direction !== 2) {
    ctx.translate(0, bob)
    expression(ctx, avatar, direction)
  }
  return canvas
}

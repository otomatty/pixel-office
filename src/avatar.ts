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

function expression(ctx: CanvasRenderingContext2D, avatar: Avatar, side: boolean) {
  const { base, face, body } = avatar
  const ink = '#261624'
  const shadow = body >= 4 ? '#59282a' : '#b64f3d'
  const dot = (color: string, x: number, y: number, w = 1, h = 1) => {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }
  for (const x of side ? [29] : [19, 27]) {
    const outer = x === 19 ? x - 1 : x + 2
    if (face === 1 || face === 6 || (face === 7 && x !== 19)) {
      dot(ink, x - 1, 17, 4)
      if (face !== 6) {
        dot(ink, x, 16, 2)
        dot(['#ffd8aa', '#edaf75', '#c17b51', '#96523e'][body >> 1], x, 17, 2)
      }
    } else {
      dot(ink, x, 15, 2, 4)
      dot('#65322e', x + 1, 18)
      dot('#ffe8c0', x, 16)
      if (base) dot(ink, outer, 15)
    }
    if (face === 3) {
      dot(ink, outer, 13)
      dot(ink, x, 14, 2)
    }
    if (face === 4) {
      dot(shadow, outer, 19)
      dot(shadow, x, 20)
      dot(shadow, x + 1, 19)
    }
    if (face === 2 || face === 5) {
      const rim = face === 2 ? '#542833' : '#303146'
      const inset = face === 2 ? 1 : 0
      dot(rim, x - 2 + inset, 14, 6 - 2 * inset)
      dot(rim, x - 2 + inset, 19, 6 - 2 * inset)
      dot(rim, x - 2, 14 + inset, 1, 6 - 2 * inset)
      dot(rim, x + 3, 14 + inset, 1, 6 - 2 * inset)
      dot('#fff6cb', x + 2, 15)
      dot(rim, side ? 22 : 23, 16, side ? 5 : 2)
    }
  }
  const x = side ? 29 : 23
  dot(shadow, x, 20, 2)
  if (face === 1 || face === 7) dot('#ef7763', x, 21, 2)
  else if (face === 0 && !side) dot(shadow, x + 2, 19)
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
  if (view !== 2) {
    ctx.translate(0, bob)
    expression(ctx, avatar, view === 1)
  }
  return canvas
}

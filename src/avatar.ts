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

// Colors in each ramp go from the lower edge in shadow to the upper-left highlight.
const ink = '#271f37'
const white = '#fffaf0'
const skinTones = [
  ['#ad5951', '#e6926b', '#ffc297', '#ffdbb7'],
  ['#914442', '#cc7451', '#ed9e65', '#ffc489'],
  ['#783637', '#a6503a', '#ce754e', '#f29e64'],
  ['#512433', '#77312e', '#9b503b', '#c87750'],
]
const hairColors = [
  ['#38243a', '#533039', '#764137', '#a7623f'],
  ['#642642', '#9d3934', '#d55b39', '#fa9453'],
  ['#9a4b30', '#d68232', '#ffba46', '#ffe483'],
  ['#202041', '#35315f', '#4b477e', '#796caa'],
  ['#4c4c71', '#808bab', '#b7c7da', '#e5ebff'],
  ['#8a3757', '#bf4d63', '#ed7882', '#ffadb1'],
  ['#482450', '#703a80', '#98559c', '#cf80c0'],
  ['#183950', '#216068', '#328c86', '#69c9b1'],
]
const shirtColors = [
  ['#1c346e', '#2756b8', '#3893f9', '#75d3ff'],
  ['#963e24', '#d76924', '#ffb42b', '#ffe48a'],
  ['#204446', '#22735a', '#4bab68', '#98d47e'],
  ['#585073', '#9698b4', '#e2ebf7', '#ffffff'],
  ['#1c1f3b', '#313058', '#454a74', '#637395'],
  ['#792540', '#b9303c', '#f55b4c', '#ff9d70'],
  ['#523483', '#8251b5', '#b58bee', '#dfbffa'],
  ['#1c4f63', '#188486', '#42c6a9', '#96efd4'],
]
const pantsColors = [
  ['#243059', '#34548c', '#5986be'],
  ['#26223c', '#3c3851', '#585575'],
  ['#7c4b3c', '#ae744d', '#e6aa6e'],
  ['#252548', '#403e76', '#616a9b'],
  ['#273867', '#31679e', '#78abd4'],
  ['#826889', '#d4afbd', '#fff1e2'],
  ['#35402f', '#57704b', '#87a558'],
  ['#512734', '#743e3b', '#a6623c'],
]

const W = 32,
  H = 40
type Paint = (color: string, x: number, y: number, width?: number, height?: number) => void

// Draw each layer on the same grid. Outline the combined silhouette just once,
// so even a swinging sleeve and a ponytail meeting mid-stride have clean edges.
function raster(mirror: boolean) {
  const pixels = Array.from({ length: W * H }, () => '')
  const paint: Paint = (color, x, y, w = 1, h = 1) => {
    for (let row = y; row < y + h; row++) pixels.fill(color, row * W + x, row * W + x + w)
  }
  function finish() {
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')!
    if (mirror) {
      ctx.translate(W, 0)
      ctx.scale(-1, 1)
    }
    for (let i = 0; i < pixels.length; i++) {
      const edge = pixels[i - 1] || pixels[i + 1] || pixels[i - W] || pixels[i + W]
      const color = pixels[i] || (edge ? ink : '')
      if (!color) continue
      ctx.fillStyle = color
      ctx.fillRect(i % W, Math.floor(i / W), 1, 1)
    }
    return canvas
  }
  return { paint, finish }
}

function face(p: Paint, avatar: Avatar, side: boolean, skin: string[]) {
  const { base, face } = avatar
  const [shade, peach, cheek, light] = skin
  const start = side ? 12 : 7
  p(shade, start, 9, 25 - start, 11)
  p(shade, start + 2, 20, 21 - start, 2)
  p(peach, start, 10, 25 - start, 9)
  p(peach, start + 1, 18, 23 - start, 2)
  p(peach, start + 3, 20, 19 - start, 1)
  p(cheek, start + 1, 11, 23 - start, 8)
  p(cheek, start + 2, 19, 21 - start)
  p(light, start + 2, 11, 21 - start, 7)
  p(light, start + 4, 18, 17 - start, 2)
  if (side) {
    p(peach, 24, 16, 2, 2)
    p(light, 24, 16)
  }
  for (const x of side ? [21] : [11, 19]) {
    const left = x === 11
    const edge = x + (left ? -1 : 2)
    p(avatar.body < 4 ? '#f49074' : shade, edge - 1, 17, 3)
    if (face === 4) {
      p(shade, edge - 1, 18)
      p(shade, edge + 1, 17)
    }
    if (face === 3) {
      p(ink, x, 12, 2)
      p(ink, edge, 11)
    } else {
      p(shade, x, 12, 2)
    }
    if (face === 1 || face === 6 || (face === 7 && !left)) {
      p(ink, x - 1, 15, 4)
      if (face !== 6) {
        p(ink, x, 14, 2)
        p(light, x, 15, 2)
      }
    } else {
      p(ink, x, 14, 2, 3)
      if (base) p(ink, edge, 14)
      p(white, x, 14)
    }
    if (face === 2 || face === 5) {
      const rim = face === 2 ? '#472536' : '#3b4963'
      const inset = face === 2 ? 1 : 0
      p(rim, x - 2 + inset, 13, 6 - inset * 2)
      p(rim, x - 2 + inset, 17, 6 - inset * 2)
      p(rim, x - 2, 13 + inset, 1, 5 - inset * 2)
      p(rim, x + 3, 13 + inset, 1, 5 - inset * 2)
      p(white, x + 2, 14)
      p(rim, side ? 14 : 15, 14, side ? 5 : 2)
    }
  }
  const lip = avatar.body >= 4 ? ink : '#a24443'
  const x = side ? 22 : 15
  if (face === 1 || face === 3 || face === 7) {
    p(lip, x - 1, 18, side ? 3 : 4)
    p('#ef6266', x, 19, 2)
  } else {
    p(lip, x, 19, 2)
    if (face !== 6) p(lip, x + 2, 18)
  }
}

// Bottom edge of the fringe at each column. The same crown sits on top of
// bangs, sideburns and a back layer that can extend past the shoulders.
const fringes = [
  [16, 15, 12, 12, 13, 12, 11, 10, 11, 11, 10, 9, 8, 9, 10, 10, 10, 11, 14, 16],
  [18, 16, 12, 11, 11, 11, 10, 9, 11, 11, 12, 11, 11, 10, 10, 11, 11, 12, 16, 18],
  [15, 14, 13, 12, 12, 11, 11, 10, 10, 9, 8, 7, 8, 8, 9, 10, 10, 11, 13, 15],
  [19, 17, 12, 11, 11, 11, 11, 11, 11, 9, 11, 11, 11, 11, 11, 11, 11, 12, 17, 19],
  [14, 13, 12, 11, 10, 11, 12, 11, 9, 10, 11, 11, 9, 8, 9, 10, 9, 10, 13, 14],
  [15, 14, 11, 11, 11, 10, 10, 9, 9, 8, 8, 7, 9, 10, 10, 11, 11, 12, 15, 16],
  [17, 15, 13, 11, 10, 10, 10, 9, 9, 8, 8, 9, 9, 10, 10, 10, 11, 13, 15, 17],
  [15, 14, 11, 11, 10, 10, 9, 8, 9, 10, 10, 11, 11, 12, 11, 10, 10, 11, 14, 16],
]

function tails(p: Paint, style: number, side: boolean, swing: number) {
  const [dark, shadow, main, light] = hairColors[style]
  if (style === 1 || style === 3) {
    const length = style === 1 ? 14 : 8
    p(dark, 5, 11, side ? 10 : 22, length)
    p(shadow, 6, 12, 8, length - 1)
    p(main, 6, 11, 2, length - 2)
    if (!side) p(shadow, 24, 11, 2, length - 1)
  }
  if (style === 6 || (style === 7 && side)) {
    for (const x of side ? [4] : [4, 24]) {
      const delta = x < 16 ? -1 : 1
      p(dark, x, 9, 4, 12)
      p(dark, x + delta + swing, 15, 4, 8)
      p(shadow, x, 11, 4, 8)
      p(main, x + delta, 12, 3, 6)
      p(light, x + delta, 13, 2)
      p(shadow, x + delta + swing, 18, 2, 4)
      p('#ffd856', x, 9, 4, 2)
    }
  }
}

function hair(p: Paint, avatar: Avatar, side: boolean, back: boolean, skin: string[]) {
  const style = avatar.hair
  const [dark, shadow, main, light] = hairColors[style]
  const lower = side
    ? [18, 19, 19, 19, 19, 18, 17, 16, 16, 16, 16, 17, 15, 12, 10, 9, 10, 11, 11, 12]
    : fringes[style]
  for (let col = 0; col < 20; col++) {
    const x = col + 6
    const edge = Math.min(col, 19 - col)
    const y = [8, 6, 5, 4, 4, 3, 3][edge] ?? 2
    const end = back ? Math.min(21, 17 + edge) : lower[col]
    p(dark, x, y, 1, end - y)
    p(shadow, x, y, 1, end - y - 1)
    const h = Math.max(1, end - y - (col > 14 ? 4 : 2))
    p(main, x, y, 1, h)
    if (col < 14) p(light, x, y)
    if (edge > 2 && col % 4 !== 0 && end - y > 6) p(shadow, x, y + h - 1, 1, 2)
  }
  p(shadow, 5, 9, 1, 6)
  if (style === 2 || style === 6) {
    p(light, 17, 4, 2)
    p(shadow, 16, 5, 2)
    p(shadow, 15, 6, 1, 2)
  }
  p(dark, 25, 10, 1, 6)
  p(light, 8, 7, 3, 2)
  p(main, 8, 8)
  p(light, 11, 6, 3, 2)
  p(light, 15, 6, 2)
  p(light, 21, 7, 2)
  if (style === 0 || style === 4) {
    p(main, 10, 2, 2, 2)
    p(light, 9, 1, 2)
    p(shadow, 5, 6, 2)
    p(main, 5, 5)
    p(main, 23, 4, 2, 2)
    p(shadow, 20, 4, 2)
    if (style === 4) {
      p(light, 16, 1, 2)
      p(main, 20, 2, 2, 2)
      p(main, 24, 8, 3)
      p(shadow, 5, 12)
    }
  }
  if (style === 5) {
    const x = side ? 5 : 12
    p(dark, x, 2, 8, 4)
    p(shadow, x + 1, 1, 6, 4)
    p(light, x + 2, 1, 3, 2)
    p('#ffcc4b', x + 1, 5, 6)
  }
  if (back && (style === 1 || style === 3)) {
    const length = style === 1 ? 15 : 9
    p(dark, 6, 11, 20, length)
    p(shadow, 7, 11, 18, length - 1)
    p(main, 7, 10, 15, length - 3)
    p(light, 8, 13, 1, 3)
    p(light, 10, 12, 1, 3)
    for (const x of [8, 11, 14, 19, 21]) p(shadow, x, 6 + length, 1, 4)
  }
  if (back && style === 7) {
    p('#ffcc4b', 13, 9, 6, 2)
    p(dark, 12, 11, 8, 15)
    p(shadow, 13, 11, 6, 14)
    p(light, 14, 11, 4, 3)
    p(main, 13, 11, 4, 13)
    p(light, 14, 12, 2, 2)
  }
  if (!back) {
    for (const x of side ? [13] : [6, 23]) {
      p(skin[0], x, 15, 3, 4)
      p(skin[2], x, 15, 3, 3)
      p(skin[1], x + 1, 16)
      if (avatar.base) p('#ffe05f', x + 1, 18)
    }
  }
}

export function drawAvatar(
  avatar: Avatar,
  direction: 0 | 1 | 2 | 3,
  frame: number,
): HTMLCanvasElement {
  const { paint, finish } = raster(direction === 3)
  const { base, body, hair: style, top, bottom } = avatar
  const side = direction === 1 || direction === 3
  const back = direction === 2
  const skin = skinTones[Math.floor(body / 2)]
  const [dark, shadow, main, light] = shirtColors[top]
  const [seam, fold, cloth] = pantsColors[bottom]
  const phase = frame % 4
  const step = [0, 1, 0, -1][phase]
  const passing = phase === 2
  const bounce = Math.abs(step)
  // The head and torso rise on the passing pose. Feet stay anchored at y=38.
  const p: Paint = (c, x, y, w, h) => paint(c, x, y + bounce, w, h)
  const half = (side ? 5 : 6) + (body % 2) - base
  const skirt = bottom === 3 || bottom === 5
  tails(p, style, side, step)
  for (const sign of [-1, 1]) {
    const stride = sign * step
    const x = side ? 13 : 16 + (sign < 0 ? -6 : 1) - (passing ? sign : 0)
    const offset = side ? (passing ? sign * 2 : stride * 4) : 0
    const lift = side ? (offset < 0 ? 2 : 0) : Math.max(0, -stride * 2)
    const boot = bottom === 7
    paint(seam, x, 30, 5, 5)
    paint(seam, x + offset / 2, 32, 5, 4)
    paint(fold, x + offset / 2, 32, 4, 3)
    paint(cloth, x + offset / 2, 32, 3, 2)
    paint(skirt || bottom === 4 ? skin[1] : fold, x + offset, 34, 5, 2)
    if (boot) paint(fold, x + offset, 34, 5, 2)
    const toe = x + offset + (side || sign > 0 ? 0 : -1)
    paint(ink, toe, 36 - lift, 6, 3)
    paint(boot ? fold : white, toe + 1, 36 - lift, 4)
    paint(boot ? cloth : '#9993ab', toe, 38 - lift, 6)
  }
  if (skirt) {
    p(seam, 9, 29, 14, 5)
    p(fold, 9, 30, 14, 3)
    for (const x of [10, 14, 18]) p(cloth, x, 30, 3, 3)
  }
  const arm = (sign: number) => {
    const swing = sign * step
    const x = side ? 13 : sign < 0 ? 12 - half : 15 + half
    const dx = side ? (passing ? -sign * 2 : -swing * 4) : 0
    const y = 28 - (side ? bounce : swing)
    p(ink, x, 23, 5, 6)
    p(shadow, x + 1, 23, 3, 5)
    p(ink, x + dx / 2, 25, 5, 5)
    p(main, x + dx / 2, 25, 4, 4)
    p(light, x + dx / 2, 25, 2, 2)
    p(dark, x + dx, y - 1, 5, 3)
    p(shadow, x + dx, y - 1, 4, 2)
    p(skin[0], x + dx + 1, y + 1, 3, 3)
    p(skin[3], x + dx + 1, y + 1, 3, 2)
  }
  arm(-1)
  if (!side) arm(1)
  p(dark, 16 - half, 21, half * 2, 10)
  p(shadow, 16 - half, 22, half * 2 - 1, 8)
  p(main, 17 - half, 23, half * 2 - 3, 6)
  p(light, 17 - half, 23, 2, 3)
  if (top === 0) {
    p(shadow, 11, 21, 10, 3)
    p(light, 12, 22, 7)
    if (!back && !side) {
      p(white, 14, 23, 1, 3)
      p(white, 17, 23, 1, 3)
      p(shadow, 13, 28, 6)
    }
  } else if (top === 6 || top === 5) {
    p(light, 16 - half, 25, half * 2 - 1, 2)
    p(white, 17 - half, 25, half * 2 - 3)
  } else if (!back && !side) {
    p(white, 13, 22, 6, 2)
    p(white, 14, 24, 4, 2)
    p(shadow, 16, 26, 1, 4)
    if (top === 4 || top === 3) {
      p('#b42840', 15, 23, 2, 5)
      p('#ff6555', 15, 24, 1, 3)
    } else {
      p(white, 16, 27)
      p(white, 16, 29)
    }
  }
  if (side) arm(1)
  if (!back) face(p, avatar, side, skin)
  hair(p, avatar, side, back, skin)
  return finish()
}

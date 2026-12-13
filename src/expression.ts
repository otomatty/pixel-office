import type { Avatar } from './types'

// Eye centres measured in the original 304 × 380 cells, before bob and mirroring.
// Each row gives front left x, right x, y, then profile x and y.
const eyes = [
  [132, 170, 122, 182, 121],
  [133, 171, 112, 180, 111],
  [132, 170, 106, 182, 105],
  [133, 171, 112, 181, 112],
  [135, 170, 119, 184, 117],
  [135, 170, 113, 188, 110],
  [135, 170, 113, 182, 112],
  [135, 170, 104, 188, 104],
]

// Sample the lit cheek on the already tinted face. The shadow of the fringe
// covers the upper lid, while the bottom of the eye blends into the cheek.
function closeEye(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  outward: number,
  side: boolean,
  hair: number,
) {
  const sample = ctx.getImageData(x + (side ? -7 : -8 * outward) - 1, y + 1, 3, 3).data
  const skin = [0, 1, 2].map((i) => {
    let sum = 0
    for (; i < sample.length; i += 4) sum += sample[i]
    return Math.round(sum / 9)
  })
  const warm = (amount: number) =>
    `rgb(${skin[0] - amount * 0.35} ${skin[1] - amount} ${skin[2] - amount * 0.9})`
  const shade = ctx.createLinearGradient(x, y - 14, x, y + 14)
  shade.addColorStop(0, warm(hair < 4 ? 66 : 28))
  shade.addColorStop(0.35, warm(20))
  shade.addColorStop(0.55, warm(1))
  shade.addColorStop(0.9, warm(0))
  shade.addColorStop(1, warm(7))
  ctx.fillStyle = shade
  ctx.fillRect(x - 6, y - 9, 12, side ? 22 : 24)
  // The upper lashes vary by hairstyle. Follow the steps around the bangs
  // rather than replacing a rectangle of hair above the eye.
  if (side) {
    ctx.fillRect(x - 5, y - 13, hair < 4 ? 10 : 12, 5)
    if (hair >= 4) {
      ctx.fillRect(x - 8, y - 10, 15, 4)
      ctx.fillRect(x - 8, y - 8, 4, 3)
    }
  } else {
    const top = hair === 4 ? -14 : -13
    const span = hair < 4 ? 9 : 11
    const bottom = hair < 4 ? -8 : -6
    ctx.fillRect(x + (outward < 0 ? -span : -5), y + top, span + 5, bottom - top)
  }
}

export function applyExpression(
  ctx: CanvasRenderingContext2D,
  avatar: Avatar,
  direction: 0 | 1 | 3,
): void {
  const { hair, face, body } = avatar
  if (face === 0) return
  const side = direction !== 0
  const [left, right, frontY, profile, profileY] = eyes[hair]
  const y = side ? profileY : frontY
  const ink = '#251723'
  const shade = ['#b75b40', '#9e4731', '#71302b', '#512226'][body >> 1]
  const dot = (color: string, x: number, top: number, w: number, h: number) => {
    ctx.fillStyle = color
    ctx.fillRect(x, top, w, h)
  }

  ctx.save()
  ctx.globalCompositeOperation = 'source-atop'
  for (const x of side ? [profile] : [left, right]) {
    const outward = x === right ? 1 : -1
    // The wink stays on the character's left eye as the head turns.
    const wink = face === 7 && (direction === 3 || x === right)
    if (face === 1 || face === 6 || wink) {
      closeEye(ctx, x, y, outward, side, hair)
      if (wink) {
        // A small inward chevron keeps a profile wink distinct from a smile.
        const edge = x + (outward < 0 ? -8 : 3)
        dot(ink, edge, y - 5, 5, 5)
        dot(ink, x - 3, y - 2, 6, 5)
        dot(ink, x + (outward > 0 ? -7 : 2), y + 1, 5, 4)
        dot(ink, x - 3, y + 4, 6, 5)
        dot(ink, edge, y + 7, 5, 4)
        continue
      }
      const asleep = face === 6
      const width = side ? 14 : 18
      const line = asleep ? y + 6 : y - 1
      const corner = y + 3
      dot('#55302b', x - width / 2, corner + 2, 4, 4)
      dot('#55302b', x + width / 2 - 4, corner + 2, 4, 4)
      dot(ink, x - width / 2, corner, 4, 5)
      dot(ink, x + width / 2 - 4, corner, 4, 5)
      dot(ink, x - width / 2 + 3, line, width - 6, 5)
    } else if (face === 2 || face === 5) {
      const round = face === 2
      const rim = round ? '#542f29' : '#262437'
      const shine = round ? '#de9253' : '#8186a2'
      const w = side ? 10 : 16
      const h = round ? 16 : 13
      const inset = round ? (side ? 5 : 7) : 2
      for (const sign of [-1, 1]) {
        const edge = x + (sign < 0 ? -w : w - 4)
        dot(rim, edge, y - h + inset, 4, (h - inset) * 2)
        const end = y + (sign < 0 ? -h : h - 4)
        dot(rim, x - w + inset, end, (w - inset) * 2, 4)
        if (round) {
          const step = side ? 2 : 3
          dot(rim, edge - sign * step, y - h + step, 5, 5)
          dot(rim, edge - sign * step, y + h - step - 5, 5, 5)
        }
      }
      dot(shine, x - w + inset, y - h, 6, 2)
      dot('#ffe2ac', x - w + 3, y - h + inset, 3, 3)
      if (side) dot(rim, x - w - 19, y - 4, 20, 4)
      else if (x === right) dot(rim, left + w, y - 4, right - left - w * 2, 4)
    } else if (face === 3) {
      // Angle the inner brow down, retaining the painted iris.
      dot(ink, x + (outward < 0 ? -9 : 1), y - 15, 8, 4)
      dot(ink, x - 4, y - 12, 8, 4)
      dot(ink, x + (outward < 0 ? 3 : -10), y - 9, 7, 4)
    } else if (face === 4) {
      const cheek = x + outward * (side ? 11 : 3)
      dot(shade, cheek - 5, y + 14, 3, 3)
      dot(shade, cheek + 1, y + 17, 3, 3)
      dot(shade, cheek + 5, y + 13, 3, 3)
    }
  }
  if (face === 1 || face === 7) {
    const mouth = side ? profile + 6 : 152
    const line = y + (side ? 18 : 21)
    dot(shade, mouth - 4, line, 8, 3)
    dot(shade, mouth - 6, line - 3, 3, 3)
    if (!side) dot(shade, mouth + 3, line - 3, 3, 3)
    if (face === 1) dot('#ea8860', mouth - 3, line + 3, 6, 2)
    if (side && direction === 1 && face === 7) {
      dot(shade, profile - 14, y + 10, 3, 5)
      dot(shade, profile - 9, y + 9, 3, 5)
    }
  }
  ctx.restore()
}

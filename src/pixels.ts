import { generator } from './canvas'

// Texels per metre. Keep a common grid on the deck, treads and furniture.
export const density = 24

const knot = ['    +++++', '  --.....---', '--..####-...--', '  --....---', '    ++++++']

// Short stepped strokes follow the grain. Staggered tips and the occasional
// eye keep neighbouring planks distinct without adding per-pixel noise.
export function grain(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  rand: () => number,
  tones: [string, string, string],
) {
  if (w < 5 || h < 3) return
  const [dark, shade, light] = tones
  for (let i = 0; i < (w * h) / 54; i++) {
    const u = 1 + Math.floor(rand() * (w - 4))
    const v = 1 + Math.floor(rand() * (h - 2))
    const length = Math.min(w - u - 1, 2 + Math.floor(rand() * Math.min(17, w / 3)))
    ctx.fillStyle = rand() < 0.58 ? shade : light
    ctx.fillRect(x + u, y + v, length, 1)
    if (length >= 6 && v > 1) {
      ctx.fillRect(x + u + length - 3, y + v - 1, 3, 1)
      if (u > 2) ctx.fillRect(x + u - 2, y + v - 1, 2, 1)
    }
  }
  if (w < 18 || h < 7 || rand() > 0.32) return
  const left = x + 2 + Math.floor(rand() * (w - 17))
  const top = y + 1 + Math.floor(rand() * (h - 6))
  knot.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      const mark = row[i]
      if (mark === ' ' || mark === '.') continue
      ctx.fillStyle = mark === '#' ? dark : mark === '-' ? shade : light
      ctx.fillRect(left + i, top + j, 1, 1)
    }
  })
}

const amber = ['#a75d3e', '#bd7248', '#ce8451', '#dd955b', '#e5a369', '#efb878', '#ffd893']
const pitch = 12

export function parquet(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas
  const rand = generator()
  ctx.fillStyle = '#864935'
  ctx.fillRect(0, 0, width, height)
  for (let y = 0; y < height; y += pitch) {
    for (let x = -Math.floor(rand() * 72); x < width;) {
      const w = 50 + Math.floor(rand() * 43)
      const value = rand()
      const n = value < 0.24 ? 2 : value < 0.8 ? 3 : 4
      ctx.fillStyle = amber[n]
      ctx.fillRect(x + 1, y + 1, w - 1, pitch - 1)
      ctx.fillStyle = amber[n - 1]
      ctx.fillRect(x + 1, y + 1, w - 1, 1)
      ctx.fillRect(x + 1, y + 1, 1, pitch - 1)
      ctx.fillStyle = amber[n + 1]
      ctx.fillRect(x + 2, y + pitch - 1, w - 3, 1)
      ctx.fillRect(x + w - 1, y + 2, 1, pitch - 3)
      ctx.fillStyle = amber[n + 2]
      ctx.fillRect(
        x + 3 + Math.floor(rand() * (w - 20)),
        y + pitch - 1,
        6 + Math.floor(rand() * 11),
        1,
      )
      grain(ctx, x + 1, y + 1, w - 1, pitch - 1, rand, [amber[n - 2], amber[n - 1], amber[n + 1]])
      // A pair of recessed pegs at the butt joint.
      for (const v of [3, 9]) {
        ctx.fillStyle = '#965036'
        ctx.fillRect(x + 3, y + v, 1, 1)
        ctx.fillStyle = amber[n + 2]
        ctx.fillRect(x + 3, y + v + 1, 1, 1)
      }
      x += w
    }
  }
}

const textiles = {
  teal: ['#173f50', '#205565', '#31777a', '#48958d', '#78b595', '#f1c478', '#ffe6b6'],
  rust: ['#672f3d', '#943e39', '#b8533c', '#d46d45', '#ed9960', '#f5bd6d', '#ffe1a4'],
  mat: ['#143d48', '#21505a', '#2f666a', '#397673', '#62a790', '#9dd7ad', '#ffedc1'],
}

// One quadrant of the rust runner's rosette, using the palette indices above.
const rosette = [
  '66154565222',
  '65534452222',
  '15123312222',
  '53255221232',
  '44355421222',
  '54324412222',
  '65122122112',
  '52211221442',
  '22222214555',
  '22232214532',
  '22222222526',
]

// Five by seven lettering is kept on the same pixel grid as the woven edge.
const welcome = [
  [17, 17, 17, 21, 21, 27, 17],
  [31, 16, 16, 30, 16, 16, 31],
  [16, 16, 16, 16, 16, 16, 31],
  [14, 17, 16, 16, 16, 17, 14],
  [14, 17, 17, 17, 17, 17, 14],
  [17, 27, 21, 21, 17, 17, 17],
  [31, 16, 16, 30, 16, 16, 31],
]

export function rug(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  width: number,
  height: number,
  pattern: keyof typeof textiles,
) {
  const w = Math.round(width * density),
    h = Math.round(height * density)
  const colors = textiles[pattern]
  ctx.save()
  ctx.translate(Math.round(cx * density - w / 2), Math.round(cy * density - h / 2))
  ctx.fillStyle = '#6d342974'
  ctx.fillRect(1, 2, w, h)
  // Mirror the diamond and rosette repeats at the centre of each rug.
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = Math.min(i, w - 1 - i),
        y = Math.min(j, h - 1 - j)
      const edge = Math.min(x, y)
      const u = Math.abs(((Math.abs(i - (w >> 1)) + 10) % 20) - 10)
      const v = Math.abs(((Math.abs(j - (h >> 1)) + 10) % 20) - 10)
      const r = u + v
      let tone: number
      if (edge < 2) tone = 0
      else if (edge === 2 || edge === 7) tone = 5
      else if (edge < 7) tone = (Math.max(x, y) + edge) % 4 < 2 ? 1 : 4
      else if (pattern === 'mat') tone = (i + j) % 4 === 0 ? 3 : 2
      else if (pattern === 'rust') tone = Number(rosette[v][u])
      else if (r <= 2 || r >= 18) tone = 6
      else if (r <= 5 && Math.min(u, v) <= 1) tone = 4
      else if (r === 7 || r === 13) tone = 5
      else if (r === 10) tone = 0
      else tone = r < 7 || r > 13 ? 2 : 3
      ctx.fillStyle = colors[tone]
      ctx.fillRect(i, j, 1, 1)
    }
  }
  ctx.fillStyle = colors[6]
  for (let i = 2; i < w - 2; i += 3) {
    ctx.fillRect(i, -2, 1, 2)
    ctx.fillRect(i, h, 1, 2)
  }
  if (pattern === 'mat') {
    // Widen the stems so the lettering survives the low camera angle.
    const columns = [0, 2, 3, 4, 5, 7]
    ctx.translate(Math.round((w - 61) / 2), Math.round((h - 14) / 2))
    welcome.forEach((rows, n) =>
      rows.forEach((bits, y) => {
        for (let x = 0; x < 5; x++)
          if (bits & (16 >> x))
            ctx.fillRect(n * 9 + columns[x], y * 2, columns[x + 1] - columns[x], 2)
      }),
    )
  }
  ctx.restore()
}

import spritesUrl from './assets/originals.png'
import type { Avatar } from './types'

export const width = 304
export const height = 380
export const center = width / 2
export type View = 0 | 1 | 2
export type Context = CanvasRenderingContext2D

export function surface() {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas.getContext('2d')!
}

// Each actor occupies one row of native-size front / right / back cels.
// Keep the stored part ids independent of the order in which the art was made.
export const originals: readonly Avatar[] = [
  { base: 0, hair: 0, top: 0, bottom: 0, body: 0, face: 0 },
  { base: 1, hair: 1, top: 1, bottom: 3, body: 0, face: 0 },
  { base: 0, hair: 2, top: 2, bottom: 2, body: 0, face: 0 },
  { base: 1, hair: 3, top: 5, bottom: 7, body: 0, face: 0 },
  { base: 0, hair: 4, top: 4, bottom: 1, body: 0, face: 0 },
  { base: 1, hair: 5, top: 6, bottom: 5, body: 0, face: 0 },
  { base: 1, hair: 6, top: 3, bottom: 4, body: 0, face: 0 },
  { base: 0, hair: 7, top: 7, bottom: 6, body: 0, face: 0 },
]

const sheet = new Image()
export function loadAvatars() {
  sheet.src = spritesUrl
  return sheet.decode()
}

// Pixel coordinates in the source cells. The cut follows the underside of
// the hair, including the locks that fall in front of the shoulders.
export type Pattern = {
  chin: number
  hairline: [string, string, string]
  hem: number
  wrist: number
  hand: number
  halfWaist: number
  stride: number
  sleeve: string
}

export const patterns: Pattern[] = [
  {
    chin: 160,
    hem: 267,
    wrist: 251,
    hand: 282,
    halfWaist: 43,
    stride: 281,
    hairline: [
      'H114 V153 H129 V158 H139 V161 H166 V157 H180 V152 H198 V146',
      'H141 V151 H154 V157 H172 V159 H206',
      'H112 V152 H129 V156 H178 V152 H193 V146',
    ],
    sleeve: 'M123 179 L144 172 L164 192 V238 L163 254 H167 V281 H123 L110 248 Z',
  },
  {
    chin: 149,
    hem: 263,
    wrist: 244,
    hand: 273,
    halfWaist: 43,
    stride: 296,
    hairline: [
      'V195 H93 V186 H101 V176 H109 V171 H121 V166 H129 V148 H177 V166 H185 V173 H197 V185 H206 V194 H256',
      'V210 H112 V197 H119 V187 H127 V165 H135 V158 H150 V151 H164 V148 H220',
      'V195 H103 V190 H122 V193 H135 V199 H174 V193 H195 V188 H209 V196',
    ],
    sleeve: 'M131 176 L148 167 L165 183 V243 H168 V272 H129 V234 H121 Z',
  },
  {
    chin: 143,
    hem: 246,
    wrist: 226,
    hand: 274,
    halfWaist: 43,
    stride: 279,
    hairline: [
      'H120 V137 H133 V143 H172 V137 H186 V132',
      'H135 V136 H159 V141 H210',
      'H117 V134 H137 V137 H174 V133 H192 V130',
    ],
    sleeve: 'M121 171 L138 163 L157 173 V222 H152 V236 L165 251 V271 H126 L122 228 H111 Z',
  },
  {
    chin: 150,
    hem: 238,
    wrist: 250,
    hand: 277,
    halfWaist: 40,
    stride: 279,
    hairline: [
      'V155 H120 V150 H134 V151 H175 V148 H185 V157',
      'V154 H147 V150 H193',
      'V155 H123 V158 H180 V154',
    ],
    sleeve: 'M129 181 L149 177 L165 190 V229 L159 248 H164 V273 H127 V249 H111 L112 220 Z',
  },
  {
    chin: 151,
    hem: 264,
    wrist: 256,
    hand: 283,
    halfWaist: 44,
    stride: 286,
    hairline: [
      'H126 V148 H135 V152 H168 V148 H181 V143',
      'V147 H151 V152 H214',
      'H117 V145 H134 V150 H170 V145 H191 V140',
    ],
    sleeve: 'M122 178 L136 166 L154 182 V248 H157 V283 H118 L113 249 Z',
  },
  {
    chin: 147,
    hem: 258,
    wrist: 245,
    hand: 266,
    halfWaist: 42,
    stride: 322,
    hairline: [
      'V158 H119 V146 H136 V148 H169 V145 H185 V158',
      'V155 H135 V143 H169 V146 H190 V157',
      'V158 H116 V140 H189 V158',
    ],
    sleeve: 'M133 169 L148 157 L166 178 V226 L161 242 H164 V268 H128 V240 H115 V206 Z',
  },
  {
    chin: 147,
    hem: 238,
    wrist: 223,
    hand: 264,
    halfWaist: 40,
    stride: 270,
    hairline: [
      'V190 H111 V161 H122 V140 H133 V147 H170 V141 H184 V159 H194 V190',
      'V191 H111 V163 H122 V140 H152 V146 H180 V157 H207',
      'V190 H111 V154 H124 V142 H183 V151 H196 V190',
    ],
    sleeve: 'M124 176 L141 161 L155 172 V203 L149 224 L155 247 V264 H117 V224 H111 Z',
  },
  {
    chin: 139,
    hem: 249,
    wrist: 237,
    hand: 266,
    halfWaist: 44,
    stride: 273,
    hairline: [
      'H119 V134 H133 V140 H173 V132 H188 V155',
      'V165 H113 V132 H156 V138 H205',
      'V137 H132 V149 H139 V164 H164 V155 H177 V138',
    ],
    sleeve: 'M124 167 L144 151 L163 170 V221 L158 238 H164 V265 H127 V234 H112 Z',
  },
]

export function headShape(row: number, view: View) {
  const p = patterns[row]
  return new Path2D(`M0 0 V${p.chin - 12} ${p.hairline[view]} H${width} V0 Z`)
}

const tints = [
  [1, 1, 1],
  [0.94, 0.81, 0.7],
  [0.81, 0.61, 0.5],
  [0.63, 0.44, 0.39],
]
// The caller cuts clothing and paints optional expressions on its copy.
// A cached canvas would let one outfit change the next.
const tinted = new Map<number, ImageData>()

// Only dye warm pixels in the face, hand and ankle regions. Never run the
// original palette through a colour transform, even for a custom outfit.
export function artwork(row: number, view: View, tone: number) {
  const ctx = surface()
  const key = tone * 24 + row * 3 + view
  const cached = tinted.get(key)
  if (cached) {
    ctx.putImageData(cached, 0, 0)
    return ctx
  }
  ctx.drawImage(sheet, view * width, row * height, width, height, 0, 0, width, height)
  if (!tone) return ctx

  const { chin, wrist, hand, halfWaist } = patterns[row]
  const image = ctx.getImageData(0, 0, width, height)
  const data = image.data
  const [red, green, blue] = tints[tone]
  const side = view === 1
  for (let y = chin - 58; y < height; y++) {
    const face = y <= chin + 14 && view !== 2
    const hands = y >= wrist && y < hand
    const legs =
      (row === 6 && y >= 297 && y < 329) ||
      (row === 5 && y >= 322 && y < 338) ||
      (row === 3 && y >= 338 && y < 350)
    if (!face && !hands && !legs) continue
    for (let x = 77; x <= 227; x++) {
      const offset = Math.abs(x - center)
      if (face && (side ? x < 129 || x > 204 : offset > 43)) continue
      if (hands && (side ? x < 119 || x > 165 : offset < halfWaist)) continue
      const i = (y * width + x) * 4
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2]
      if (r < 148 || g < 85 || r - g < 14 || r - b < 42 || b < g * 0.48) continue
      data[i] *= red
      data[i + 1] *= green
      data[i + 2] *= blue
    }
  }
  ctx.putImageData(image, 0, 0)
  tinted.set(key, image)
  return ctx
}

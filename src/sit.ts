import {
  artwork,
  center,
  height,
  patterns,
  surface,
  width,
  type Context,
  type Pattern,
  type View,
} from './sprite'

// Native cell coordinates. Anchor the bottom of the thigh to the 3D cushion.
// Boots, cuffs, pleats and pockets come from the wearer's actual outfit.
export const seatLine = 300
const belt = 251
export const seatedDrop = 30
const collar = 162
const fabrics = [
  '#373855',
  '#252136',
  '#a76a38',
  '#33334b',
  '#453747',
  '#693734',
  '#343450',
  '#837649',
]

// In profile the thigh runs horizontally, the shin hangs over the edge
// and the second boot sits slightly further forward, in shadow.
function profile(ctx: Context, legs: HTMLCanvasElement, row: number) {
  const skirt = row === 1 || row === 5
  const shorts = row === 6
  const knee = shorts ? 305 : row === 5 ? 328 : row === 1 ? 306 : 303
  const foot = (offset: number, lift: number) => {
    ctx.drawImage(
      legs,
      96,
      knee,
      112,
      height - knee,
      183 + offset,
      (skirt ? 287 : 270) - lift,
      94,
      skirt ? 93 : 110,
    )
  }
  ctx.filter = 'brightness(62%)'
  foot(11, 6)
  ctx.filter = 'none'
  foot(0, 0)
  if (skirt) {
    // Spread the original pleated hem across both knees.
    const waist = patterns[row].hand + 1
    ctx.save()
    ctx.clip(
      new Path2D(
        'M109 244 H241 V248 H252 V254 H258 V270 H262 V298 H255 V303 H119 V299 H111 V295 H107 V251 H109 Z',
      ),
    )
    ctx.fillStyle = fabrics[row]
    ctx.fillRect(104, 242, 161, 64)
    ctx.drawImage(legs, 103, waist, 98, knee - waist - 2, 105, belt - 2, 155, 54)
    ctx.restore()
    return
  }
  const outline = new Path2D(
    'M111 244 H234 V247 H247 V251 H255 V257 H261 V277 H255 V286 H215 V291 H207 V297 H187 V300 H125 V295 H116 V287 H111 Z',
  )
  ctx.save()
  ctx.clip(outline)
  ctx.fillStyle = fabrics[row]
  ctx.fillRect(104, 239, 166, 64)
  // Turn the material grain with the thigh, including the cargo pocket.
  ctx.save()
  ctx.translate(112, 297)
  ctx.rotate(-Math.PI / 2)
  const start = patterns[row].hand + 1
  const end = shorts ? 300 : row === 7 ? 328 : 330
  ctx.drawImage(legs, 116, start, 57, end - start, 0, 0, 56, 146)
  ctx.restore()
  ctx.fillStyle = '#1e122e61'
  ctx.fillRect(111, 284, 98, 16)
  ctx.fillRect(111, 276, 65, 8)
  ctx.fillRect(192, 281, 18, 6)
  ctx.fillStyle = '#fff3c327'
  ctx.fillRect(174, 252, 60, 5)
  ctx.fillRect(226, 257, 15, 5)
  ctx.strokeStyle = '#231820'
  ctx.lineWidth = 9
  ctx.stroke(outline)
  ctx.restore()
}

function lap(ctx: Context, legs: HTMLCanvasElement, row: number, back: boolean) {
  const skirt = row === 1 || row === 5
  const start = patterns[row].hand + 1
  const knee = skirt ? patterns[row].stride + 5 : 306
  // The knees come forward together. Separate the boots slightly so the
  // soles remain readable even at the default zoom.
  for (const sign of [-1, 1]) {
    const x = sign < 0 ? 0 : center
    ctx.drawImage(
      legs,
      x,
      knee,
      center,
      height - knee,
      x + sign * (skirt || back ? 2 : 7),
      283,
      center,
      back ? 97 : 80,
    )
  }
  ctx.drawImage(legs, 72, start, 160, knee - start + 6, 66, belt - 4, 172, skirt ? 54 : 50)
  if (skirt || back) return

  // Round the forward-facing knees with a stepped rim, a light top and
  // a dark fold above the shins. Keep the fabric from the selected trousers.
  const cap = new Path2D(
    'M-21 256 H18 V261 H25 V268 H29 V289 H24 V295 H17 V300 H-17 V295 H-24 V289 H-27 V269 H-24 V261 H-21 Z',
  )
  for (const sign of [-1, 1]) {
    ctx.save()
    ctx.translate(center + sign * 32, 0)
    ctx.clip(cap)
    ctx.fillStyle = fabrics[row]
    ctx.fillRect(-28, 256, 58, 46)
    ctx.drawImage(
      legs,
      sign === -1 ? center - 46 : center + 5,
      start,
      41,
      knee - start - 5,
      -28,
      255,
      58,
      45,
    )
    ctx.fillStyle = '#24132769'
    ctx.fillRect(-28, 285, 58, 16)
    ctx.fillRect(-24, 291, 48, 8)
    ctx.fillStyle = '#fff0bf39'
    ctx.fillRect(-18, 270, 34, 5)
    ctx.fillRect(-12, 266, 22, 4)
    ctx.strokeStyle = '#241927'
    ctx.lineWidth = 7
    ctx.stroke(cap)
    ctx.restore()
  }
}

// Bend each sleeve at the elbow. Keep the face and hair at native resolution,
// and shorten only the torso between the collar and the bent waist.
function upperBody(
  ctx: Context,
  source: HTMLCanvasElement,
  upper: Pattern,
  view: View,
  breadth: number,
  desk: boolean,
) {
  const waist = Math.round(upper.halfWaist * breadth)
  ctx.drawImage(source, 0, 0, width, collar, 0, seatedDrop, width, collar)
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, collar + seatedDrop, width, view === 1 ? belt - collar - seatedDrop : 44)
  if (view !== 1)
    ctx.rect(center - waist, collar + seatedDrop, 2 * waist, belt - collar - seatedDrop + 2)
  ctx.clip()
  const seam = view === 1 ? Math.min(upper.hem, upper.wrist - 2) : upper.hem + 3
  ctx.drawImage(
    source,
    0,
    collar,
    width,
    seam - collar,
    0,
    collar + seatedDrop,
    width,
    belt - collar - seatedDrop + 3,
  )
  ctx.restore()
  // Even a wide sleeve must stay below the original chin and long locks.
  ctx.beginPath()
  ctx.rect(0, collar + seatedDrop, width, height - collar - seatedDrop)
  ctx.clip()
  if (view === 1) {
    const elbow = upper.hand - 60
    // Carry the original cuff and hand to the tabletop. Adjust the sleeve
    // between elbow and wrist without stretching the fingers.
    const sleeve = surface()
    sleeve.translate(center, 0)
    sleeve.scale(breadth, 1)
    sleeve.translate(-center, 0)
    sleeve.clip(new Path2D(upper.sleeve))
    sleeve.setTransform(1, 0, 0, 1, 0, 0)
    sleeve.drawImage(source, 0, 0)
    const pivot = center - Math.round(9 * breadth)
    function segment(
      from: number,
      length: number,
      x: number,
      y: number,
      angle: number,
      reach: number,
    ) {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(angle)
      if (desk) ctx.scale(0.86, 1)
      ctx.drawImage(sleeve.canvas, pivot - 40, from, 80, length, -40, 0, 80, reach)
      ctx.restore()
    }
    if (desk) {
      // Shoulder to elbow, forearm on the table, level hand at the keys.
      segment(elbow - 24, 29, 135, 204, -0.96, 54)
      segment(elbow - 6, 39, 166, 234, -1.86, 89)
      segment(elbow + 31, 29, 241, 210, -1.47, 34)
    } else {
      segment(elbow - 6, 66, 134, 225, -1.36, 70)
    }
    return
  }
  for (const sign of [-1, 1]) {
    const elbow = upper.hand - 52
    const x = center + sign * waist
    const y = desk ? 211 : view === 0 ? 216 : 224
    ctx.save()
    ctx.translate(x - sign * 4, y)
    ctx.rotate(sign * (desk ? 0.48 : view === 0 ? 0.82 : 0.32))
    ctx.scale(1, desk ? 0.65 : view === 0 ? 0.96 : 0.69)
    ctx.drawImage(
      source,
      sign < 0 ? x - 60 : x,
      elbow - 4,
      60,
      upper.hand - elbow + 5,
      sign < 0 ? -60 : 0,
      -4,
      60,
      upper.hand - elbow + 5,
    )
    ctx.restore()
  }
}

export function sit(
  source: HTMLCanvasElement,
  shirt: number,
  row: number,
  view: View,
  tone: number,
  breadth: number,
  desk: boolean,
) {
  const ctx = surface()
  ctx.imageSmoothingEnabled = false
  const legs = artwork(row, view, tone).canvas
  ctx.save()
  ctx.translate(center, 0)
  ctx.scale(view === 1 ? Math.min(1.07, breadth) : breadth, 1)
  ctx.translate(-center, 0)
  if (view === 1) profile(ctx, legs, row)
  else lap(ctx, legs, row, view === 2)
  ctx.restore()
  upperBody(ctx, source, patterns[shirt], view, breadth, desk)
  return ctx.canvas
}

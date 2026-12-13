import { surface, width, center, height, type Context, type Pattern, type View } from './sprite'

function part(
  ctx: Context,
  source: HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number,
  dx: number,
  dy: number,
) {
  ctx.drawImage(source, x, y, w, h, x + dx, y + dy, w, h)
}

// A leg pivots at the hip and knee. Keep the shoe level on contact rather
// than rotating the entire silhouette around the hip.
function profileLeg(
  ctx: Context,
  source: HTMLCanvasElement,
  hip: number,
  ankle: number,
  stride: number,
) {
  const knee = Math.round((hip + ankle) / 2)
  const reach = Math.min(1, (ankle - hip) / 48)
  const dx = Math.round(stride * reach)
  const lift = stride < 0 ? Math.round(10 * reach) : 0
  const bend = Math.round(dx * 0.5 + lift * 0.45)
  const kneeLift = Math.round(lift * 0.6)
  const joint = (from: number, to: number, offset: number, travel: number, rise: number) => {
    const length = to - from
    const dy = length - rise
    ctx.save()
    ctx.translate(center + offset, from - (from === hip ? 0 : kneeLift))
    ctx.rotate(-Math.atan2(travel, dy))
    ctx.scale(1, Math.hypot(travel, dy) / length)
    // Restrict the moving piece to the leg, leaving a little overlap at each joint.
    ctx.drawImage(source, center - 56, from - 3, 112, length + 5, -56, -3, 112, length + 5)
    // Continue the cuff through the ankle clip. The rotated lower edge
    // otherwise leaves a triangular gap above the heel during a stride.
    if (to === ankle) {
      ctx.drawImage(source, center - 56, ankle - 6, 112, 6, -56, length, 112, 24)
    }
    ctx.restore()
  }
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, hip - 2, width, ankle - lift - hip + 3)
  ctx.clip()
  joint(hip, knee, 0, bend, kneeLift)
  joint(knee, ankle, bend, dx - bend, lift - kneeLift)
  ctx.restore()
  part(ctx, source, center - 68, ankle - 4, 136, height - ankle + 4, dx, -lift)
}

export function walk(
  source: HTMLCanvasElement,
  upper: Pattern,
  lower: Pattern,
  view: View,
  phase: number,
) {
  const ctx = surface()
  const side = view === 1
  const step = [0, 1, 0, -1][phase]
  const drop = step ? 4 : -2
  // Use the same trouser length adjustment as the outfit compositor.
  const scale = upper === lower ? 1 : (380 - upper.hem) / (373 - lower.hem)
  const level = (y: number) => Math.round(376 - (376 - y) * scale)
  const split = Math.max(upper.hand + 1, level(lower.stride))
  if (side) {
    const stride = step ? step * 28 : -6
    const ankle = level(342)
    ctx.filter = 'brightness(65%)'
    profileLeg(ctx, source, split, ankle, -stride)
    ctx.filter = 'none'
    profileLeg(ctx, source, split, ankle, stride)
  } else {
    for (const sign of [-1, 1]) {
      const lift = Math.max(0, step * sign * (view === 0 ? 1 : -1) * 13)
      const dx = step ? 0 : -sign * 4
      part(ctx, source, sign === 1 ? center : 0, split, center, height - split, dx, -lift)
    }
  }
  // The upper body moves by a whole number of native pixels. It overlaps
  // both thighs, so the belt stays continuous as the legs pass one another.
  part(ctx, source, 0, 0, width, split + 4, 0, drop)
  if (side && step) {
    const sleeve = new Path2D(upper.sleeve)
    ctx.save()
    ctx.translate(0, drop)
    ctx.clip(sleeve)
    // A strip of the side seam and trouser fabric sits behind the moving arm.
    ctx.drawImage(
      source,
      167,
      upper.chin + 40,
      9,
      upper.hem - upper.chin - 40,
      110,
      upper.chin + 40,
      62,
      upper.hem - upper.chin - 40,
    )
    ctx.drawImage(
      source,
      128,
      upper.hand + 3,
      39,
      12,
      108,
      upper.hem,
      67,
      upper.hand - upper.hem + 2,
    )
    ctx.restore()
    const shoulder = upper.chin + 38
    ctx.save()
    ctx.translate(143, shoulder + drop)
    ctx.rotate(step * 0.35)
    ctx.translate(-143, -shoulder)
    ctx.clip(sleeve)
    ctx.drawImage(source, 0, 0)
    ctx.restore()
  } else if (!side && step) {
    const left = step * (view === 0 ? 1 : -1) > 0
    const x = left ? 0 : center + upper.halfWaist
    const w = center - upper.halfWaist
    const start = upper.wrist - 15
    ctx.clearRect(x, start + drop, w, upper.hand - start)
    part(ctx, source, x, start + 9, w, upper.hand - start - 9, 0, drop - 9)
  }
  return ctx.canvas
}

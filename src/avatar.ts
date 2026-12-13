import { applyExpression } from './expression'
import {
  artwork,
  patterns,
  originals,
  headShape,
  surface,
  width,
  height,
  center,
  type Context,
  type View,
} from './sprite'
import type { Avatar } from './types'
import { walk } from './walk'
import { sit } from './sit'
export { originals, loadAvatars } from './sprite'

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
    '原画の顔',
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
    'クロップドパンツ',
  ],
}

const shirts = choices.top.map((_, top) => originals.findIndex((a) => a.top === top))
const pants = choices.bottom.map((_, bottom) => originals.findIndex((a) => a.bottom === bottom))

// The cuffs hang below the belt. Keep both hands with the top and lay
// the replacement trousers behind them, anchoring the shoes at y=375.
function dress(ctx: Context, shirt: number, pair: number, view: View, tone: number) {
  const upper = patterns[shirt]
  const lower = patterns[pair]
  const legs = artwork(pair, view, tone)
  const side = view === 1
  const start = lower.hem + 3
  const y = upper.hem - 4
  // Only the fabric between the cuffs is part of the lower garment.
  if (side) {
    legs.drawImage(legs.canvas, 114, lower.hand, 60, 12, 114, start, 60, lower.hand - start)
  } else {
    const half = lower.halfWaist
    legs.clearRect(0, 0, center - half, lower.hand)
    legs.clearRect(center + half, 0, center - half, lower.hand)
  }

  if (side) {
    // Preserve the hand in front of the hip.
    const sleeve = new Path2D(upper.sleeve)
    const hand = surface()
    hand.clip(sleeve)
    hand.drawImage(ctx.canvas, 0, 0)
    ctx.clearRect(0, upper.hem, width, height)
    ctx.drawImage(hand.canvas, 0, 0)
  } else {
    ctx.clearRect(0, upper.hand, width, height - upper.hand)
    ctx.clearRect(center - upper.halfWaist, upper.hem, 2 * upper.halfWaist, upper.hand - upper.hem)
  }
  ctx.globalCompositeOperation = 'destination-over'
  ctx.drawImage(legs.canvas, 0, start, width, 376 - start, 0, y, width, 376 - y)
  ctx.globalCompositeOperation = 'source-over'
}

// The long hair conceals the shoulders, especially from behind. If a
// shorter cut exposes them, continue the cardigan up to the collar.
function shoulders(ctx: Context, shirt: number, view: View) {
  ctx.save()
  ctx.globalCompositeOperation = 'destination-over'
  if (shirt === 1) {
    const seam = view === 1 ? 215 : 201
    ctx.clip(
      new Path2D(
        view === 1
          ? 'M134 143 H163 L177 204 V220 H117 V180 Z'
          : 'M129 140 H175 V149 L196 158 L211 188 V211 H93 V188 L108 158 L129 149 Z',
      ),
    )
    ctx.drawImage(ctx.canvas, 0, seam, width, 22, 0, 140, width, seam - 137)
  } else if (view === 2 && shirt === 7) {
    ctx.drawImage(ctx.canvas, 127, 166, 50, 18, 127, 131, 50, 37)
  }
  ctx.restore()
}

// The nape and profile can end higher than the chin in the front drawing.
const profile = [159, 148, 141, 150, 152, 146, 146, 138]
const nape = [156, 149, 137, 158, 150, 140, 142, 138]

function buildWidth(avatar: Avatar, shirt: number) {
  return (avatar.body % 2) * 0.12 + (originals[shirt].base - avatar.base) * 0.09
}

function assemble(avatar: Avatar, view: View, direction: 0 | 1 | 2 | 3) {
  const { hair, body } = avatar
  const shirt = shirts[avatar.top],
    pair = pants[avatar.bottom]
  const tone = body >> 1
  const ctx = artwork(shirt, view, tone)
  if (shirt !== pair) dress(ctx, shirt, pair, view, tone)

  const breadth = buildWidth(avatar, shirt)
  if (hair === shirt && !breadth) {
    if (direction !== 2 && avatar.face) applyExpression(ctx, avatar, direction)
    return ctx.canvas
  }

  // Match at the collar. The face and hair always keep their own aspect
  // ratio, even when the wearer changes build or swaps clothing.
  const result = surface()
  const head = artwork(hair, view, tone)
  if (direction !== 2 && avatar.face) applyExpression(head, avatar, direction)
  const boundary = headShape(shirt, view)
  ctx.save()
  ctx.clip(boundary)
  ctx.clearRect(0, 0, width, height)
  ctx.restore()
  shoulders(ctx, shirt, view)
  result.drawImage(ctx.canvas, -center * breadth, 0, width * (1 + breadth), height)
  const collar = (row: number) =>
    view === 0 ? patterns[row].chin : view === 1 ? profile[row] : nape[row]
  const dy = Math.max(hair === 5 ? -2 : -7, collar(shirt) - collar(hair))
  result.translate(0, dy + (hair === shirt ? 0 : 3))
  result.clip(headShape(hair, view))
  result.drawImage(head.canvas, 0, 0)
  return result.canvas
}

export type AvatarPose = number | 'sit' | 'desk'

export function drawAvatar(
  avatar: Avatar,
  direction: 0 | 1 | 2 | 3,
  frame: AvatarPose,
): HTMLCanvasElement {
  const view = direction === 3 ? 1 : direction
  const pose = assemble(avatar, view, direction)
  const shirt = shirts[avatar.top]
  const pair = pants[avatar.bottom]
  const image =
    typeof frame !== 'number'
      ? sit(
          pose,
          shirt,
          pair,
          view,
          avatar.body >> 1,
          1 + buildWidth(avatar, shirt),
          frame === 'desk',
        )
      : frame % 4 === 0
        ? pose
        : walk(pose, patterns[shirt], patterns[pair], view, frame % 4)
  if (direction !== 3) return image
  const ctx = surface()
  ctx.translate(width, 0)
  ctx.scale(-1, 1)
  ctx.drawImage(image, 0, 0)
  return ctx.canvas
}

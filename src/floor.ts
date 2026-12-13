import * as THREE from 'three'
import { paint } from './canvas'
import { boards, rugs } from './surfaces'
import { entrance, halfDepth, halfWidth, islands, plants, steps, stepRise } from './layout'

const W = 2 * halfWidth,
  D = 2 * halfDepth
const white = '#fff4df'

function texture(ctx: CanvasRenderingContext2D) {
  const map = new THREE.CanvasTexture(ctx.canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.magFilter = THREE.NearestFilter
  return new THREE.MeshBasicMaterial({ map })
}

export function floorPlan() {
  const px = 64
  const ctx = paint(W * px, D * px)
  // Stagger the board seams between rows of tiles.
  ctx.fillStyle = '#ffdaac'
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.globalAlpha = 0.63
  for (let y = 0; y < ctx.canvas.height; y += boards.height) {
    const start = (y / boards.height) % 2 ? -boards.width / 2 : 0
    for (let x = start; x < ctx.canvas.width; x += boards.width) ctx.drawImage(boards, x, y)
  }
  ctx.globalAlpha = 1
  ctx.setTransform(px, 0, 0, px, halfWidth * px, halfDepth * px)
  // Brass plugs mark four-metre grid intersections in the boards.
  for (let x = -halfWidth + 4; x < halfWidth; x += 4)
    for (let z = -halfDepth + 4; z < halfDepth; z += 4) {
      ctx.fillStyle = '#a96335'
      ctx.fillRect(x - 0.064, z - 0.064, 0.128, 0.128)
      ctx.fillStyle = '#ffe49a'
      ctx.fillRect(x - 0.046, z - 0.046, 0.092, 0.092)
    }
  // Project the four window bays across the boards.
  ctx.save()
  ctx.transform(1, 0, -0.49, 1, -0.49 * halfDepth, 0)
  const sun = ctx.createLinearGradient(0, -halfDepth, 0, 7)
  sun.addColorStop(0, '#fffde1c8')
  sun.addColorStop(1, '#ffea8606')
  ctx.fillStyle = sun
  for (const side of [-1, 1])
    for (let i = 0; i < 5; i++) {
      const x = side * (i < 3 ? 3.1 + 1.77 * i : 12.6 + 1.77 * (i - 3))
      for (const offset of [-0.83, 0.025]) {
        ctx.fillRect(x + offset, -9.9, 0.8, 4.85)
        ctx.fillRect(x + offset, -4.9, 0.8, 8.5)
      }
    }
  ctx.restore()
  function mat(
    x: number,
    z: number,
    w: number,
    d: number,
    c: string,
    edge: string,
    pattern?: keyof typeof rugs,
  ) {
    ctx.fillStyle = '#88432750'
    ctx.fillRect(x - w / 2 + 0.05, z - d / 2 + 0.04, w, d)
    ctx.fillStyle = c
    ctx.fillRect(x - w / 2, z - d / 2, w, d)
    if (pattern) {
      ctx.globalAlpha = 0.8
      ctx.drawImage(rugs[pattern], x - w / 2 + 0.11, z - d / 2 + 0.11, w - 0.22, d - 0.22)
      ctx.globalAlpha = 1
    }
    ctx.strokeStyle = edge
    ctx.lineWidth = 0.04
    ctx.strokeRect(x - w / 2 + 0.1, z - d / 2 + 0.1, w - 0.2, d - 0.2)
    for (let k = 0; k < w - 0.2; k += 0.12) {
      for (const side of [-1, 1]) {
        ctx.fillStyle = edge
        ctx.fillRect(x - w / 2 + k + 0.06, z + (side * d) / 2, 0.065, side * 0.08)
      }
    }
  }
  mat(-9.66, 0.34, 4.06, 4.34, '#3e9195', '#d0efc3', 'teal')
  mat(-13.52, -7.36, 3.4, 2.6, '#d07443', '#ffd49c', 'rust')
  mat(12.2, 5.6, 5.28, 4.5, '#356873', '#fcefc2', 'teal')
  mat(9.46, 1.5, 3.98, 4.04, '#e37550', '#ffe2a0', 'rust')
  mat(0, entrance.z, 3.33, 1.52, '#326d71', '#b4f1d0')
  ctx.font = 'bold .56px monospace'
  ctx.textAlign = 'center'
  ctx.fillStyle = white
  ctx.fillText('WELCOME', 0, entrance.z + 0.21)

  function shadow(x: number, z: number, w: number, d: number) {
    ctx.save()
    ctx.shadowColor = '#733c2680'
    ctx.shadowBlur = 16
    ctx.fillStyle = '#77362048'
    ctx.fillRect(x - w / 2 - 0.08, z - d / 2 + 0.08, w + 0.05, d + 0.06)
    ctx.restore()
  }
  for (const { x, z, width, seatsPerSide: n } of islands) {
    shadow(x, z, width, 2)
    for (const side of [-1, 1]) {
      for (let i = 0; i < n; i++)
        shadow(x + (width / n) * (i + 0.5 - n / 2), z + side * 1.27, 0.57, 0.57)
    }
  }
  for (const [x, z] of plants) shadow(x, z, 0.77, 0.78)
  shadow(-10.85, 0.2, 1.35, 3.65)
  shadow(-9, 0.2, 1.05, 2)
  shadow(-9.7, 3.85, 3.4, 1.4)
  shadow(13.85, -1.65, 1.7, 5.05)
  shadow(9.45, 1.5, 1.65, 1.4)
  for (const side of [-1, 1]) shadow(9.45, 1.5 + side * 1.119, 0.57, 0.57)
  shadow(12.2, 5.6, 4, 1.65)
  shadow(-13.5, -7, 2.1, 0.8)
  shadow(-9.7, -5.6, 3.55, 1.42)
  shadow(-13.6, 0.1, 0.85, 6.5)
  shadow(0, -halfDepth, W, 1.2)
  for (const side of [-1, 1]) {
    shadow(side * halfWidth, 0, 0.7, D)
    shadow(side * 13.5, -8.85, 3.5, 1.08)
  }
  // Contact shade immediately under each tread.
  for (const { halfSpan, rear } of steps) {
    for (let i = 0; i < 5; i++) {
      ctx.strokeStyle = '#5d2d1d13'
      ctx.lineWidth = 0.08 * (i + 1)
      ctx.beginPath()
      ctx.moveTo(-halfSpan, halfDepth)
      ctx.lineTo(-halfSpan, rear)
      ctx.lineTo(halfSpan, rear)
      ctx.lineTo(halfSpan, halfDepth)
      ctx.stroke()
    }
  }
  return texture(ctx)
}

export type Box = (
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  depth: number,
  color: string,
) => void

// The floor UVs stay in world space
// so board seams, sunlight, and furniture shadows line up across the steps.
export function buildFloor(material: THREE.Material, box: Box) {
  const bounds: THREE.Box3[] = []
  const vertices: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  function deck(left: number, right: number, back: number, front: number, y: number) {
    // Use the solid volume for picking so the vertical face of a step also
    // leads to its tread. The lower deck has zero thickness.
    bounds.push(
      new THREE.Box3(new THREE.Vector3(left, 0, back), new THREE.Vector3(right, y, front)),
    )
    const i = vertices.length / 3
    for (const z of [back, front]) {
      for (const x of [left, right]) {
        vertices.push(x, y, z)
        uv.push(x / W + 0.5, 0.5 - z / D)
      }
    }
    indices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3)
  }
  box(0, -0.24, 0, W + 0.3, 0.43, D + 0.25, '#784432')
  box(0, -0.085, 0, W + 0.38, 0.14, D + 0.34, '#efb877')
  box(0, 0.021, halfDepth, 3.39, 0.042, 0.34, white)
  deck(-steps[0].halfSpan, steps[0].halfSpan, steps[0].rear, halfDepth, 0)

  steps.forEach(({ halfSpan, rear }, i) => {
    const outer = steps[i + 1] ?? { halfSpan: halfWidth, rear: -halfDepth }
    const top = (i + 1) * stepRise
    deck(-outer.halfSpan, outer.halfSpan, outer.rear, rear, top)
    for (const s of [-1, 1])
      deck(
        s < 0 ? -outer.halfSpan : halfSpan,
        s < 0 ? -halfSpan : outer.halfSpan,
        rear,
        halfDepth,
        top,
      )

    // Solid oak plinth with a recessed shadow line and a light overhanging nosing.
    const middle = top - stepRise / 2
    const depth = halfDepth - rear
    const width = halfWidth - halfSpan
    const walnut = i % 2 ? '#995336' : '#ae613b'
    box(0, middle - 0.012, (rear - halfDepth) / 2, W, stepRise, halfDepth + rear, walnut)
    box(0, top - 0.057, rear, W, 0.07, 0.066, '#6f3926')
    box(0, top - 0.018, rear + 0.014, W, 0.048, 0.095, '#ffd694')
    for (const s of [-1, 1]) {
      box(
        s * (halfSpan + width / 2),
        middle - 0.012,
        rear + depth / 2,
        width,
        stepRise,
        depth,
        walnut,
      )
      box(s * halfSpan, top - 0.057, rear + depth / 2, 0.066, 0.07, depth, '#6f3926')
      box(
        s * (halfSpan - 0.014),
        top - 0.018,
        rear + depth / 2 + 0.01,
        0.095,
        0.048,
        depth,
        '#ffd694',
      )
      for (const x of [1.55, 5.95]) {
        box(s * x, middle - 0.026, rear + 0.005, 0.48, 0.093, 0.023, '#703b26')
        box(s * x, middle - 0.025, rear + 0.02, 0.38, 0.048, 0.024, '#fffbd4')
      }
      for (const z of [0.1, 4, 8.9]) {
        box(s * (halfSpan - 0.005), middle - 0.026, z, 0.023, 0.093, 0.48, '#703b26')
        box(s * (halfSpan - 0.02), middle - 0.025, z, 0.024, 0.048, 0.38, '#fffbd4')
      }
    }
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  function pick(ray: THREE.Ray) {
    let closest: THREE.Vector3 | undefined
    for (const volume of bounds) {
      const hit = ray.intersectBox(volume, new THREE.Vector3())
      if (
        hit &&
        (!closest || hit.distanceToSquared(ray.origin) < closest.distanceToSquared(ray.origin))
      ) {
        // Keep floating point roundoff on a riser from selecting the lower level.
        closest = hit.clamp(volume.min, volume.max)
      }
    }
    return closest
  }
  return { mesh: new THREE.Mesh(geometry, material), pick }
}

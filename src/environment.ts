import { generator } from './canvas'
import * as THREE from 'three'
import { coffeeTableX, floorHeight, plants, wallVisible } from './layout'
import {
  benches,
  cafeChairs,
  desks,
  meeting,
  meetingRows,
  seatById,
  sofas,
  stools,
  type Seat,
} from './seats'
import { buildFloor, floorPlan } from './floor'
import { type Finish, furnitureAtlas, tintScale } from './furniture'
import { buildWalls } from './walls'
import { createExterior } from './exterior'
import { createLighting, lightAt } from './lighting'

const wood = '#c47c49',
  oak = '#efb877',
  walnut = '#955939'
const white = '#fff4df',
  ink = '#354260',
  silk = '#fffdf2',
  mint = '#68c9a3'
const accents = ['#f98462', '#6fadd9', '#ffd367', mint, '#ae90cd', '#427b9c']

// Bake cuboids together by visibility group, keeping the furniture mesh
// separate so it can also cast shadows from the current light direction.
export function buildOffice(scene: THREE.Scene) {
  scene.background = new THREE.Color(0x28292c)
  const cube = new THREE.BoxGeometry()
  const vert = cube.attributes.position
  const normal = cube.attributes.normal
  const atlas = furnitureAtlas()
  const p: number[] = [],
    uv: number[] = [],
    colors: number[] = [],
    index: number[] = []
  const rand = generator()
  const pick = () => accents[Math.floor(rand() * accents.length)]
  const color = new THREE.Color()
  function flush(parent: THREE.Object3D) {
    const material = new THREE.MeshBasicMaterial({ vertexColors: true, map: atlas.map })
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    geometry.setIndex(index.slice())
    const mesh = new THREE.Mesh(geometry, material)
    parent.add(mesh)
    p.length = colors.length = uv.length = index.length = 0
    return mesh
  }

  // Keep the original bounds for pointer picking. Testing the boxes avoids
  // raycasting tens of thousands of triangles on each mouse move.
  const parts: { bounds: THREE.Box3; seat?: Seat }[] = []
  let placingFurniture = false
  function box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    c: string,
    finish?: Finish,
  ) {
    if (placingFurniture) {
      y += floorHeight(x, z)
      parts.push({
        bounds: new THREE.Box3(
          new THREE.Vector3(x - w / 2, y - h / 2, z - d / 2),
          new THREE.Vector3(x + w / 2, y + h / 2, z + d / 2),
        ),
      })
    }
    const offset = p.length / 3
    color.set(c).multiplyScalar(tintScale)
    // BoxGeometry emits the two X, Y and Z faces in pairs.
    for (let side = 0; side < 2; side++) atlas.face(uv, finish, d, h)
    // The deck covers the broad horizontal faces of the risers and plinth.
    const horizontal = !placingFurniture && finish === 'wood' ? undefined : finish
    for (let side = 0; side < 2; side++) atlas.face(uv, horizontal, w, d)
    for (let side = 0; side < 2; side++) atlas.face(uv, finish, w, h)
    for (let i = 0; i < vert.count; i++) {
      p.push(x + vert.getX(i) * w, y + vert.getY(i) * h, z + vert.getZ(i) * d)
      const k =
        normal.getY(i) > 0
          ? 1
          : normal.getY(i) < 0
            ? 0.43
            : normal.getZ(i)
              ? 0.8
              : normal.getX(i) > 0
                ? 0.57
                : 0.66
      colors.push(color.r * k, color.g * k, color.b * (0.92 * k + 0.08))
    }
    for (const i of cube.index!.array) index.push(i + offset)
  }

  function pot(x: number, y: number, z: number, s: number, c = white) {
    const b = (
      u: number,
      v: number,
      a: number,
      w: number,
      h: number,
      d: number,
      col: string,
      finish?: Finish,
    ) => box(x + u * s, y + v * s, z + a * s, w * s, h * s, d * s, col, finish)
    b(0, 0.26, 0, 0.52, 0.52, 0.52, c, 'enamel')
    b(0, 0.5, 0, 0.62, 0.13, 0.62, c, 'enamel')
    b(0, 0.57, 0, 0.52, 0.03, 0.52, '#704329')
    b(0, 0.98, 0, 0.07, 0.88, 0.07, '#447144')
    const greens = ['#1d8460', '#3aaa65', '#87ce50', '#52bc65', '#98d659']
    for (let i = 0; i < 13; i++) {
      const angle = i * 2.4
      const t = 0.72 + i * 0.063
      const col = greens[(i * 3 + (i > 6 ? 1 : 0)) % greens.length]
      for (let l = 0; l < 3; l++) {
        const r = 0.1 + l * (0.17 - i * 0.006)
        b(Math.cos(angle) * r, t + l * 0.097, Math.sin(angle) * r, 0.235, 0.175, 0.235, col, 'leaf')
      }
    }
  }
  function books(x: number, y: number, z: number, n: number) {
    for (let i = 0; i < n; i++) {
      const h = 0.27 + 0.16 * rand()
      box(x + i * 0.12, y + h / 2, z, 0.115, h, 0.27, pick())
      box(x + i * 0.12, y + 0.08, z + 0.137, 0.078, 0.03, 0.012, silk)
    }
  }
  function shelves(x: number, z: number) {
    box(x, 1.12, z, 3.1, 2.24, 0.62, walnut, 'wood')
    for (let row = 0; row < 4; row++) {
      const y = 0.14 + row * 0.53
      box(x, y, z + 0.17, 3.1, 0.085, 0.72, oak, 'wood')
      for (let i = -1; i <= 1; i++) {
        const u = x + i * 0.98
        box(u - 0.49, y + 0.22, z + 0.27, 0.07, 0.53, 0.48, oak, 'wood')
        if ((row + i) % 3) books(u - 0.36, y + 0.045, z + 0.38, 4 + Math.floor(rand() * 4))
        else box(u, y + 0.21, z + 0.35, 0.72, 0.31, 0.3, row % 2 ? mint : white, 'metal')
      }
      box(x + 1.48, y + 0.22, z + 0.27, 0.07, 0.53, 0.48, oak, 'wood')
    }
    box(x, 2.24, z + 0.12, 3.2, 0.1, 0.85, oak, 'wood')
    pot(x - 0.87, 2.29, z, 0.61, '#e37d48')
  }
  function mug(x: number, y: number, z: number, c: string) {
    box(x, y + 0.095, z, 0.16, 0.19, 0.16, c, 'enamel')
    box(x, y + 0.19, z, 0.116, 0.01, 0.116, walnut)
    box(x + 0.1, y + 0.1, z, 0.075, 0.085, 0.03, c)
  }

  const floor = buildFloor(floorPlan(), box)
  scene.add(floor.mesh)
  flush(scene)
  const exterior = createExterior()
  const { facades, setClock } = buildWalls(scene, exterior.glass, { box, flush, pot })

  placingFurniture = true
  for (const side of [-1, 1]) shelves(side * 9.79, -9.71)
  box(0, 0.44, -9.52, 3, 0.88, 0.74, wood, 'wood')
  box(0, 0.88, -9.52, 3.1, 0.12, 0.88, oak, 'wood')
  for (const i of [-1, 0, 1]) {
    box(i, 0.47, -9.12, 0.95, 0.6, 0.08, white, 'metal')
    box(i, 0.67, -9.04, 0.21, 0.045, 0.07, walnut, 'wood')
  }
  books(-1.2, 0.94, -9.46, 5)
  pot(1, 0.94, -9.42, 0.53)
  for (const [x, z] of plants) pot(x, 0, z, 1 + rand() * 0.22, rand() > 0.5 ? white : '#e27b4f')

  function mark(seat: Seat, first: number) {
    for (let i = first; i < parts.length; i++) parts[i].seat = seat
  }

  function chair(seat: (typeof cafeChairs)[number]) {
    const first = parts.length
    const { x, z, side, color: c } = seat
    for (const offset of [-1, 1]) {
      box(x, 0.13, z + offset * 0.23, 0.56, 0.06, 0.09, ink)
      for (const k of [-1, 1]) box(x + k * 0.25, 0.066, z + offset * 0.23, 0.11, 0.11, 0.115, ink)
    }
    box(x, 0.13, z, 0.09, 0.08, 0.51, ink)
    box(x, 0.3, z, 0.14, 0.37, 0.14, '#4b6681', 'metal')
    box(x, 0.51, z, 0.68, 0.16, 0.64, c, 'fabric')
    box(x, 0.44, z, 0.62, 0.08, 0.59, ink)
    box(x, 0.69, z + 0.35 * side, 0.28, 0.41, 0.12, ink, 'metal')
    box(x, 0.813, z + 0.33 * side, 0.65, 0.373, 0.14, c, 'fabric')
    box(x, 1.009, z + 0.33 * side, 0.54, 0.05, 0.14, c)
    for (let i = 0; i < 3; i++)
      box(x, 0.791 + i * 0.062, z + 0.41 * side, 0.4, 0.022, 0.026, '#326196')
    for (const k of [-1, 1]) {
      box(x + k * 0.314, 0.63, z, 0.065, 0.34, 0.065, ink)
      box(x + k * 0.314, 0.8, z, 0.103, 0.067, 0.39, ink)
    }
    mark(seat, first)
  }

  function monitor(x: number, z: number, side: number) {
    box(x, 0.905, z, 0.4, 0.035, 0.32, '#445065', 'metal')
    box(x, 1.08, z, 0.12, 0.34, 0.1, '#526581', 'metal')
    box(x, 1.38, z, 0.94, 0.58, 0.092, '#283250', 'metal')
    box(x, 1.39, z + 0.05 * side, 0.856, 0.48, 0.018, '#405079')
    box(x, 1.595, z + 0.061 * side, 0.853, 0.061, 0.018, '#748dbd')
    for (let i = 0; i < 3; i++)
      box(x + side * (-0.364 + i * 0.057), 1.596, z + 0.078 * side, 0.03, 0.03, 0.012, accents[i])
    if (rand() > 0.53) {
      for (let i = 0; i < 5; i++) {
        const w = 0.22 + 0.38 * rand()
        box(
          x - 0.267 + w / 2 + (i % 2) * 0.06,
          1.5 - i * 0.067,
          z + 0.067 * side,
          w,
          0.029,
          0.01,
          pick(),
        )
      }
    } else {
      box(x - 0.115, 1.355, z + 0.067 * side, 0.44, 0.303, 0.01, '#71cff3')
      box(x - 0.115, 1.275, z + 0.074 * side, 0.44, 0.14, 0.01, '#66a470')
      box(x - 0.22, 1.434, z + 0.077 * side, 0.07, 0.069, 0.01, '#fff7bb')
      for (let i = 0; i < 3; i++)
        box(x + 0.25, 1.47 - i * 0.09, z + 0.067 * side, 0.153, 0.052, 0.01, pick())
    }
    box(x, 1.39, z - 0.06 * side, 0.11, 0.103, 0.045, '#697c98')
    box(x, 0.913, z + 0.442 * side, 0.61, 0.055, 0.205, '#8793ac', 'metal')
    for (let row = -1; row <= 1; row++)
      for (let i = -4; i <= 4; i++)
        box(x + i * 0.064, 0.951, z + 0.442 * side + row * 0.059, 0.053, 0.031, 0.049, silk)
    box(x + 0.452 * side, 0.923, z + 0.44 * side, 0.117, 0.065, 0.16, silk)
  }
  for (const { x, z, width, seatsPerSide: n, rows } of desks) {
    for (const { side, chairs } of rows) {
      const leg = x + side * (width / 2 - 0.14)
      box(leg, 0.43, z, 0.15, 0.82, 1.64, white, 'metal')
      box(leg, 0.04, z, 0.23, 0.08, 1.66, ink)
      box(x, 0.82, z + side * 0.47, width, 0.15, 0.93, '#f4c184', 'wood')
      box(x, 0.729, z + side * 0.43, width - 0.26, 0.1, 0.79, white, 'metal')
      box(x, 0.887, z + side * 0.92, width, 0.02, 0.031, '#ffe295')
      for (const [i, seat] of chairs.entries()) {
        const u = seat.x
        chair(seat)
        monitor(u, z + side * 0.288, side)
        if (rand() < 0.6) mug(u - 0.607 * side, 0.897, z + side * 0.65, pick())
        else {
          box(u - 0.56 * side, 0.933, z + side * 0.61, 0.294, 0.076, 0.42, pick())
          box(u - 0.56 * side, 0.981, z + side * 0.6, 0.257, 0.036, 0.34, silk)
          box(u - 0.58 * side, 1.003, z + side * 0.6, 0.025, 0.01, 0.277, ink)
        }
        if (i > 0) pot(u - width / n / 2, 0.9, z + side * 0.282, 0.26 + rand() * 0.14)
      }
      if (n === 2) pot(x + 0.93 * side, 0.898, z + side * 0.35, 0.33, white)
    }
    box(x, 1.14, z, width, 0.53, 0.066, '#638996', 'fabric')
    box(x, 1.42, z, width, 0.052, 0.084, '#d6dee4')
    for (const side of [-1, 1]) {
      const u = x + side * (width / 2 - 0.21)
      pot(u, 0.9, z + side * 0.22, 0.426, '#e4a44c')
    }
  }

  // Sofas, cushions and an open book on the coffee table.
  for (const { x, z, north, color: c, shade, cushions } of sofas) {
    function part(
      a: number,
      b: number,
      d: number,
      w: number,
      h: number,
      l: number,
      col: string,
      finish: Finish = 'fabric',
    ) {
      if (north) box(x + a, b, z + d, w, h, l, col, finish)
      else box(x - d, b, z + a, l, h, w, col, finish)
    }
    part(0, 0.2, 0, 3.27, 0.25, 1.14, walnut, 'wood')
    part(0, 0.36, 0, 3.39, 0.25, 1.33, shade)
    part(0, 0.64, 0.52, 3.29, 0.38, 0.21, walnut, 'wood')
    part(0, 0.72, 0.629, 3.28, 0.124, 0.075, wood, 'wood')
    for (let i = -6; i <= 6; i++) part(i * 0.244, 0.98, 0.633, 0.112, 0.613, 0.063, oak, 'wood')
    for (let i = -1; i <= 1; i++) {
      const first = parts.length
      part(i, 0.61, -0.14, 0.983, 0.32, 1.09, c)
      part(i, 0.745, -0.14, 0.945, 0.119, 1.043, '#ffa675')
      part(i, 0.55, -0.692, 0.95, 0.037, 0.027, '#ffb287')
      part(i, 0.899, 0.46, 0.99, 0.92, 0.321, c)
      part(i, 1.38, 0.46, 0.955, 0.07, 0.28, '#ffb577')
      for (const k of [-1, 1]) part(i + 0.23 * k, 1.135, 0.297, 0.064, 0.066, 0.02, shade)
      mark(cushions[i + 1], first)
    }
    for (const side of [-1, 1]) {
      const first = parts.length
      part(1.62 * side, 0.69, 0, 0.28, 0.66, 1.35, c)
      part(1.62 * side, 1.025, 0, 0.247, 0.058, 1.302, '#ffb17c')
      part(1.12 * side, 1.037, 0.05, 0.54, 0.49, 0.36, side === 1 ? '#ffc855' : white)
      part(1.12 * side, 1.063, 0.05, 0.396, 0.513, 0.304, side === 1 ? '#ffdd78' : silk)
      for (const i of [-1, 0, 1])
        part(
          1.12 * side + i * 0.144,
          1.043,
          -0.14,
          0.082,
          0.364,
          0.05,
          side === 1 ? white : '#e88751',
        )
      mark(cushions[side + 1], first)
    }
  }
  for (const i of [-1, 1])
    for (const j of [-1, 1])
      box(coffeeTableX + i * 0.36, 0.29, 0.2 + j * 0.83, 0.083, 0.58, 0.089, walnut, 'wood')
  box(coffeeTableX, 0.566, 0.2, 1.05, 0.13, 2.12, oak, 'wood')
  box(coffeeTableX, 0.65, 0.41, 0.69, 0.05, 0.53, ink)
  box(coffeeTableX, 0.68, 0.41, 0.644, 0.031, 0.465, silk)
  box(coffeeTableX, 0.699, 0.41, 0.023, 0.015, 0.454, wood, 'wood')
  for (let i = -2; i <= 2; i++)
    for (const side of [-1, 1])
      box(coffeeTableX + side * 0.165, 0.704, 0.41 + i * 0.074, 0.21, 0.016, 0.02, '#8a7c62')
  mug(coffeeTableX + 0.1, 0.63, 0.978, mint)
  pot(coffeeTableX, 0.64, -0.395, 0.38)

  // Quiet reading nook and a low planted divider along the west aisle.
  box(-13.6, 0.34, 0.1, 0.85, 0.68, 6.5, walnut, 'wood')
  box(-13.6, 0.68, 0.1, 0.89, 0.09, 6.54, oak, 'wood')
  for (let i = -3; i <= 3; i++)
    pot(-13.6, 0.72, 0.1 + i * 0.9, i % 2 ? 0.56 : 0.86, i % 2 ? white : '#d98253')
  box(-10.2, 0.41, 7.9, 3.6, 0.82, 0.75, wood, 'wood')
  box(-10.2, 0.85, 7.9, 3.7, 0.1, 0.78, oak, 'wood')
  pot(-11.45, 0.91, 7.9, 0.76)
  books(-10.7, 0.91, 7.9, 7)
  pot(-9, 0.91, 7.9, 0.56)
  // Coffee counter, espresso machine and two stools.
  box(13.87, 0.51, -1.65, 1.45, 1.01, 5.06, '#9b6645', 'wood')
  for (let i = 0; i < 25; i++) box(13.13, 0.5, -4 + i * 0.2, 0.14, 0.94, 0.099, wood, 'wood')
  box(13.84, 1.04, -1.65, 1.64, 0.14, 5.19, white, 'stone')
  box(13.96, 1.65, -2.91, 0.97, 1.08, 1.49, ink, 'metal')
  box(13.51, 1.25, -2.91, 0.66, 0.14, 1.29, '#7584a8')
  box(13.57, 2.06, -2.91, 0.87, 0.31, 1.44, '#c9d6dd', 'metal')
  for (const i of [-1, 1]) {
    box(13.39, 1.83, -2.91 + i * 0.35, 0.21, 0.19, 0.24, ink)
    mug(13.335, 1.33, -2.91 + i * 0.35, white)
    box(13.096, 2.1, -2.91 + i * 0.35, 0.063, 0.098, 0.14, i === 1 ? mint : '#ff6456')
    box(13.83, 1.45, -1.38 + i * 0.24, 0.32, 0.66, 0.35, walnut, 'wood')
    box(13.83, 1.8, -1.38 + i * 0.24, 0.36, 0.1, 0.39, oak, 'wood')
    box(13.66, 1.45, -1.38 + i * 0.24, 0.02, 0.23, 0.23, white)
  }
  pot(13.9, 1.12, 0.34, 0.65)
  mug(13.35, 1.11, -0.36, '#ffc948')
  for (const seat of stools) {
    const first = parts.length
    const { x, z } = seat
    box(x, 0.32, z, 0.45, 0.64, 0.45, walnut, 'wood')
    box(x, 0.67, z, 0.68, 0.15, 0.68, '#ffb44e', 'fabric')
    mark(seat, first)
  }
  box(9.45, 0.46, 1.5, 0.3, 0.86, 0.3, walnut, 'wood')
  box(9.45, 0.889, 1.5, 1.89, 0.13, 1.54, oak, 'wood')
  for (const seat of cafeChairs) {
    const { side } = seat
    chair(seat)
    mug(9.08, 0.952, 1.5 + side * 0.438, pick())
  }
  pot(9.69, 0.954, 1.49, 0.414)

  // Meeting table. Opposite pairs have their own laptop, notes and cup.
  const { x: tableX, z: tableZ } = meeting
  box(tableX, 0.81, tableZ, 4, 0.14, 1.65, oak, 'wood')
  box(tableX, 0.71, tableZ, 3.86, 0.07, 1.48, walnut, 'wood')
  for (const { side, chairs } of meetingRows) {
    const leg = tableX + side * 1.65
    box(leg, 0.36, tableZ, 0.16, 0.72, 1.29, white, 'metal')
    box(leg, 0.045, tableZ, 0.24, 0.09, 1.38, ink)
    for (const seat of chairs) chair(seat)

    const laptop = tableX - side * 1.29
    const hinge = tableZ + side * 0.22
    box(laptop, 0.905, hinge + side * 0.25, 0.72, 0.05, 0.5, '#bacad8')
    box(laptop, 1.144, hinge, 0.72, 0.45, 0.047, ink, 'metal')
    box(laptop, 1.15, hinge + side * 0.025, 0.64, 0.367, 0.015, '#68bced')
    for (let i = 0; i < 3; i++) {
      box(laptop, 0.936, hinge + side * (0.11 + i * 0.072), 0.59, 0.013, 0.055, ink)
      box(
        laptop - side * 0.06,
        1.22 - i * 0.075,
        hinge + side * 0.04,
        0.4 - i * 0.07,
        0.035,
        0.019,
        silk,
      )
    }
    box(laptop, 0.936, hinge + side * 0.39, 0.215, 0.012, 0.134, '#8097ad')
    mug(laptop + side * 0.58, 0.88, hinge + side * 0.31, side > 0 ? '#f97852' : mint)
    const pad = tableX + side * 1.29
    box(pad, 0.909, hinge + side * 0.27, 0.42, 0.058, 0.54, side > 0 ? '#4f99cf' : '#ef7757')
    box(pad, 0.948, hinge + side * 0.27, 0.38, 0.025, 0.5, silk)
    box(pad + side * 0.077, 0.975, hinge + side * 0.27, 0.035, 0.033, 0.365, ink)
    mug(tableX + side * 0.35, 0.88, hinge + side * 0.34, '#ffc15d')
  }
  pot(tableX, 0.88, tableZ, 0.33)

  // Two window seats with book cubbies, striped pillows and an end lamp.
  for (const { x, side, cushions } of benches) {
    const fabric = side < 0 ? '#4eb4a2' : '#659fd4'
    box(x, 0.25, -8.89, 3.5, 0.5, 1, wood, 'wood')
    box(x, 0.515, -8.85, 3.5, 0.09, 1.08, oak, 'wood')
    for (let i = -1; i <= 1; i++) {
      const seat = cushions[i + 1]
      const u = seat.x
      box(u, 0.264, -8.384, 0.88, 0.358, 0.018, walnut, 'wood')
      for (let j = 0; j < 5; j++) {
        const h = 0.235 + ((j + i + 1) % 3) * 0.04
        box(u - 0.327 + j * 0.157, 0.087 + h / 2, -8.357, 0.14, h, 0.048, pick())
      }
      const first = parts.length
      box(u, 0.661, -8.84, 0.95, 0.202, 1.01, fabric, 'fabric')
      box(u, 0.696, -8.333, 0.89, 0.029, 0.016, '#b1ede2')
      box(u, 0.992, -9.236, 0.94, 0.49, 0.232, fabric, 'fabric')
      if (i !== 0) {
        box(u, 1.018, -8.935, 0.51, 0.512, 0.29, white, 'fabric')
        for (const stripe of [-1, 0, 1])
          box(u, 1.02 + stripe * 0.128, -8.782, 0.49, 0.069, 0.023, i > 0 ? '#ff996b' : '#ffc14b')
      }
      mark(seat, first)
    }
    const lamp = x + side * 1.49
    box(lamp, 0.596, -8.93, 0.31, 0.072, 0.31, walnut, 'wood')
    box(lamp, 0.854, -8.93, 0.055, 0.459, 0.055, ink)
    box(lamp, 1.051, -8.93, 0.437, 0.15, 0.437, '#ffe190')
    box(lamp, 1.194, -8.93, 0.359, 0.151, 0.359, '#fff0ac')
  }
  for (const side of [-1, 1])
    box(-13.5 + side * 0.817, 0.238, -7, 0.115, 0.476, 0.625, walnut, 'wood')
  box(-13.5, 0.521, -7, 2.1, 0.106, 0.8, oak, 'wood')
  mug(-14.22, 0.574, -6.962, '#e77254')
  pot(-12.84, 0.574, -7.06, 0.369)
  for (const i of [-1, 0, 1]) {
    const stem = -12.84 + i * 0.118
    const bloom = 1.287 - Math.abs(i) * 0.096
    box(stem, bloom - 0.116, -7.06, 0.037, 0.232, 0.037, '#3f9252')
    box(stem, bloom, -7.06, 0.127, 0.105, 0.117, i === 0 ? '#ff7892' : '#fed565')
  }
  for (let i = 0; i < 3; i++) {
    box(-13.6 + i * 0.035, 0.618 + i * 0.088, -7, 0.52, 0.088, 0.377, accents[i])
    box(-13.6 + i * 0.035, 0.618 + i * 0.088, -6.81, 0.47, 0.048, 0.012, white)
  }

  const furniture = flush(scene)
  const lighting = createLighting(scene, floor.mesh, furniture)
  cube.dispose()

  return {
    floor,
    lighting,
    pickSeat(ray: THREE.Ray) {
      const point = new THREE.Vector3()
      let nearest = Infinity
      let seat: Seat | undefined
      for (const part of parts) {
        if (!ray.intersectBox(part.bounds, point)) continue
        const d = point.distanceToSquared(ray.origin)
        if (d < nearest) {
          nearest = d
          seat = part.seat
        }
      }
      if (seat) return { seat, distance: Math.sqrt(nearest) }
    },
    setTime(minutes: number) {
      const light = lightAt(minutes)
      setClock(minutes)
      lighting.setLight(light)
      exterior.setLight(light)
    },
    update(
      renderer: THREE.WebGLRenderer,
      camera: THREE.PerspectiveCamera,
      player: { x: number; z: number; seat?: string | null },
      distance: number,
    ) {
      lighting.seatHeight.value = seatById(player.seat)?.height ?? 0
      lighting.hero.set(player.x, floorHeight(player.x, player.z) + 0.85, player.z)
      lighting.renderShadow(renderer, camera)
      for (const { group, wall, hasWindows } of facades) {
        group.visible = wallVisible(wall, camera.position)
        if (hasWindows && group.visible) exterior.render(renderer, camera, distance)
      }
    },
    dispose() {
      lighting.dispose()
      exterior.dispose()
    },
  }
}

import * as THREE from 'three'
import { generator } from './canvas'
import { wall as bricks } from './surfaces'
import { sconces, walls, upperLevel } from './layout'
import type { Box } from './floor'

const walnut = '#955939',
  oak = '#efb877',
  wood = '#c47c49',
  white = '#fff4df',
  ink = '#354260'
const accents = ['#f98462', '#6fadd9', '#ffd367', '#68c9a3', '#ae90cd', '#427b9c']

interface Builder {
  box: Box
  flush: (parent: THREE.Object3D) => void
  pot: (x: number, y: number, z: number, size: number, color?: string) => void
}

export function buildWalls(
  scene: THREE.Scene,
  glass: THREE.Material,
  { box, flush, pot }: Builder,
) {
  const rand = generator()
  const pick = () => accents[Math.floor(rand() * accents.length)]
  function print(x: number, z: number, night: boolean) {
    box(x, 3.17, z, 1.61, 1.13, 0.09, walnut)
    box(x, 3.17, z + 0.06, 1.47, 0.99, 0.061, white)
    box(x, 3.17, z + 0.1, 1.33, 0.84, 0.029, night ? '#3a6183' : '#ffb28c')
    const moon = night ? '#fff7bd' : '#ffefba'
    box(x + 0.26, 3.32, z + 0.13, 0.27, 0.19, 0.03, moon)
    box(x + 0.26, 3.32, z + 0.13, 0.18, 0.27, 0.03, moon)
    for (let i = 0; i < 6; i++) {
      box(
        x - 0.166,
        2.917 + 0.082 * i,
        z + 0.15,
        0.971 - i * 0.15,
        0.086,
        0.025,
        i < 4 ? (night ? '#5ca5bc' : '#7497ae') : white,
      )
      box(
        x - 0.18,
        2.823 + i * 0.042,
        z + 0.18,
        0.87 - i * 0.076,
        0.04,
        0.03,
        night ? '#356985' : '#629597',
      )
      box(
        x + 0.295,
        2.8 + i * 0.043,
        z + 0.205,
        0.731 - i * 0.081,
        0.044,
        0.027,
        night ? '#274a6b' : '#347082',
      )
    }
    box(x - 0.41, 3.319, z + 0.145, 0.29, 0.058, 0.03, white)
    box(x - 0.35, 3.366, z + 0.145, 0.12, 0.047, 0.03, white)
  }
  function ivy(x: number, y: number, z: number) {
    for (let strand = 0; strand < 4; strand++) {
      const xx = x + 0.15 * strand
      const n = [8, 4, 5, 10][strand]
      box(xx, y - 0.041 * n, z, 0.036, 0.082 * n, 0.04, '#498657')
      for (let i = 0; i < n; i++) {
        const tilt = i % 2 === 0 ? 0.046 : -0.046
        const c = ['#188061', '#3e9e58', '#7dbd44', '#89cf59'][(i + strand) % 4]
        box(xx + tilt, y - 0.087 * i, z + 0.032, 0.123, 0.094, 0.087, c)
        box(xx + tilt * 1.47, y - 0.087 * i - 0.064, z + 0.045, 0.075, 0.052, 0.058, c)
      }
    }
  }
  function hand(length: number, width: number) {
    const part = new THREE.Mesh(
      new THREE.BoxGeometry(width, length, 0.025).translate(0, length / 2, 0),
      new THREE.MeshBasicMaterial({ color: ink }),
    )
    part.position.set(0, 3.34, 0.39)
    return part
  }
  const minuteHand = hand(0.32, 0.045)
  const hourHand = hand(0.22, 0.06)

  function noticeboard(group: THREE.Group) {
    // Central noticeboard with postcards and a wall clock.
    box(0, 1.95, 0.11, 2.78, 1.52, 0.26, walnut)
    box(0, 1.95, 0.26, 2.6, 1.35, 0.045, '#de9961')
    for (let i = 0; i < 7; i++) {
      const x = -1.01 + (i % 4) * 0.62 + rand() * 0.12
      const y = 2.24 - Math.floor(i / 4) * 0.55 + rand() * 0.07
      box(x, y, 0.3, 0.35, 0.46, 0.02, i % 2 ? white : pick())
      box(x, y + 0.17, 0.32, 0.05, 0.05, 0.04, '#cf5230')
      for (let j = 0; j < 3; j++) box(x, y - 0.09 * j, 0.325, 0.21, 0.025, 0.01, '#a3826b')
    }
    for (let i = -4; i <= 4; i++) {
      const w = i === 0 ? 0.98 : Math.sqrt(1 - i * i * 0.05)
      box(0, 3.34 + i * 0.1, 0.23, w, 0.1, 0.2, ink)
      if (Math.abs(i) < 4) box(0, 3.34 + i * 0.1, 0.34, w - 0.2, 0.1, 0.035, white)
    }
    group.add(hourHand, minuteHand)
    box(0, 3.34, 0.414, 0.08, 0.08, 0.03, ink)
  }

  function entry() {
    const ground = -upperLevel
    box(0, ground + 1.67, 0.12, 3.54, 3.34, 0.22, walnut)
    for (const s of [-1, 1]) {
      const x = s * 0.825
      box(x, ground + 1.58, 0.24, 1.61, 3.11, 0.08, '#44746f')
      // Solid raised panels on both leaves of the entrance door.
      for (const [y, height] of [
        [2.03, 1.84],
        [0.56, 0.75],
      ]) {
        box(x, ground + y, 0.29, 1.29, height, 0.04, '#355b5b')
        box(x, ground + y, 0.32, 1.16, height - 0.13, 0.04, '#4d8580')
      }
      box(s * 0.18, ground + 1.34, 0.37, 0.085, 0.56, 0.09, '#ffcf77')
    }
    box(0, 3.14, 0.14, 1.04, 0.42, 0.15, ink)
    box(0, 3.14, 0.23, 0.92, 0.31, 0.04, '#36be91')
    box(0, 3.14, 0.26, 0.37, 0.068, 0.01, white)
    for (const s of [-1, 1]) box(0.11, 3.14 + s * 0.062, 0.26, 0.089, 0.057, 0.01, white)
  }

  function paneling(x: number, width: number) {
    box(x, 1.06, 0.04, width, 0.85, 0.15, wood)
    const count = Math.round(width / 0.76)
    for (let i = 0; i < count; i++) {
      const offset = ((i + 0.5) / count - 0.5) * width
      box(x + offset, 1.06, 0.127, 0.055, 0.84, 0.035, walnut)
    }
    box(x, 1.5, 0.1, width + 0.08, 0.12, 0.22, oak)
  }

  function sconce(x: number) {
    const y = sconces.height
    box(x, y - 0.05, 0.095, 0.38, 0.78, 0.15, walnut)
    box(x, y, 0.21, 0.49, 0.58, 0.31, '#fff3be')
    for (const end of [-1, 1]) box(x, y + end * 0.31, 0.21, 0.56, 0.08, 0.38, '#cd9246')
  }

  const facades = walls.map((wall) => {
    const group = new THREE.Group()
    group.name = wall.name
    group.position.set(wall.x, upperLevel, wall.z)
    group.rotation.y = wall.yaw
    scene.add(group)
    const width = wall.width
    box(0, 2.06 - upperLevel / 2, -0.12, width + 0.3, 4.12 + upperLevel, 0.24, '#ffe8b4')
    const brick = new THREE.CanvasTexture(bricks)
    brick.colorSpace = THREE.SRGBColorSpace
    brick.wrapS = THREE.RepeatWrapping
    brick.repeat.x = width / 4
    const masonry = new THREE.Mesh(
      new THREE.PlaneGeometry(width, 4),
      new THREE.MeshBasicMaterial({ map: brick }),
    )
    masonry.position.set(0, 2, 0.01)
    group.add(masonry)
    box(0, 0.32 - upperLevel / 2, 0.05, width, 0.64 + upperLevel, 0.16, wood)
    box(0, 0.6, 0.09, width, 0.09, 0.21, walnut)
    box(0, 4.12, 0, width + 0.4, 0.2, 0.4, walnut)
    box(0, 4.2, 0.02, width + 0.41, 0.052, 0.42, oak)

    function bay(x: number, panes: number) {
      const w = panes * 0.94
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(w, 3.02), glass)
      pane.position.set(x, 2.23, 0.04)
      group.add(pane)
      box(x, 0.71, 0.2, w + 0.33, 0.18, 0.53, oak)
      box(x, 3.79, 0.2, w + 0.33, 0.18, 0.48, white)
      box(x, 2.81, 0.1, w + 0.04, 0.08, 0.12, white)
      for (let i = 0; i <= panes; i++) {
        box(x + (i - panes / 2) * 0.94, 2.24, 0.15, i % 2 ? 0.07 : 0.13, 3.02, 0.18, white)
      }
    }
    const hasWindows = wall.name === 'north'
    const long = wall.name === 'north' || wall.name === 'south'
    const posts = long ? [1.93, 7.84, 11.59, 15.62] : [2.22, 9.08]
    for (const s of [-1, 1]) {
      if (hasWindows) {
        const x = s * 4.87
        bay(x, 6)
        bay(s * 13.6, 4)
        for (const edge of [-1, 1]) ivy(x - 0.21 + edge * 2.52, 3.9, 0.483)
        pot(x + 0.4, 0.8, 0.23, 0.44)
        pot(x + 0.86, 0.8, 0.23, 0.32, wood)
      } else {
        const first = posts[0],
          last = posts[posts.length - 1]
        paneling((s * (first + last)) / 2, last - first)
        if (wall.name === 'south') {
          for (const x of sconces.entrance) sconce(s * x)
        } else sconce(s * sconces.side)
      }
      if (long) print(s * 9.85, 0.082, s === 1)
      for (const u of posts) {
        box(s * u, 2 - upperLevel / 2, 0.16, 0.21, 4 + upperLevel, 0.41, walnut)
      }
    }
    if (wall.name === 'north') noticeboard(group)
    else if (wall.name === 'south') entry()
    else {
      print(0, 0.082, wall.name === 'west')
      box(0, 1.69, 0.16, 3.35, 0.11, 0.44, walnut)
      pot(-1.18, 1.745, 0.18, 0.57)
      pot(1.16, 1.745, 0.18, 0.42, wood)
      ivy(-0.55, 1.76, 0.44)
    }
    flush(group)
    return { group, wall, hasWindows }
  })
  function setClock(minutes: number) {
    hourHand.rotation.z = (-2 * Math.PI * (minutes % 720)) / 720
    minuteHand.rotation.z = (-2 * Math.PI * (minutes % 60)) / 60
  }
  return { facades, setClock }
}

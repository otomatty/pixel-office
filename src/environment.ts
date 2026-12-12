import { drawSky, generator, paint } from './sky'
import * as THREE from 'three'
import { halfDepth, halfWidth, islands, plants } from './layout'

const W = 2 * halfWidth,
  D = 2 * halfDepth
const wood = '#c47c49',
  oak = '#efb877',
  walnut = '#955939'
const white = '#fff4df',
  ink = '#354260',
  silk = '#fffdf2',
  mint = '#68c9a3'
const accents = ['#f98462', '#6fadd9', '#ffd367', mint, '#ae90cd', '#427b9c']
const eye = new THREE.Vector3()
const hero = new THREE.Vector3()

export function updateOcclusion(camera: THREE.Camera, x: number, z: number) {
  eye.copy(camera.position)
  hero.set(x, 0.85, z)
}

// Cut a stippled aperture through foreground walls and objects covering the avatar.
function cutaway(material: THREE.Material, shadow?: THREE.DataTexture) {
  material.customProgramCacheKey = () => (shadow ? 'sunlit' : 'window')
  material.addEventListener('dispose', () => shadow?.dispose())
  material.onBeforeCompile = (shader) => {
    shader.uniforms.officeEye = { value: eye }
    shader.uniforms.hero = { value: hero }
    shader.uniforms.officeShadow = { value: shadow }
    shader.vertexShader =
      'varying vec3 worldPos;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nworldPos=(modelMatrix * vec4(transformed,1.)).xyz;',
      )
    shader.fragmentShader =
      'varying vec3 worldPos; uniform vec3 hero, officeEye; uniform sampler2D officeShadow;\n' +
      shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        `
        if (worldPos.z < -7.1 && officeEye.z < hero.z-1. && worldPos.y > 1.5 && worldPos.z < hero.z) discard;
        vec3 axis = normalize(officeEye-hero);
        vec3 delta = worldPos-hero;
        float ahead = dot(delta,axis);
        if (worldPos.y > .08 && ahead > .18 && dot(delta.xz,axis.xz) > .08) {
          float radius = length(delta-axis*ahead);
          float threshold = smoothstep(.88,1.7,radius);
          float pattern = fract(.25 * (floor(gl_FragCoord.x) + 2.*floor(gl_FragCoord.y)));
          if (pattern >= threshold || (worldPos.y>1.5 && radius<2.15)) discard;
        }
      `,
      )
    if (shadow)
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      vec2 uvShadow = (worldPos.xz + vec2(-.48,.72)*worldPos.y + 16.) / 32.;
      float shade = 0.;
      for(int i = 0; i<4; i++) {
        vec2 shift = vec2(i%2,i/2)-.5;
        float caster = texture2D(officeShadow, uvShadow + shift / 1200.).r * 5.;
        shade += smoothstep(.028,.095,caster-worldPos.y);
      }
      outgoingLight *= mix(vec3(1.), vec3(.57,.56,.64), shade*.25);
      #include <opaque_fragment>
    `,
      )
  }
  return material
}

// The world is static, so rasterize its sun-facing height map only once.
// Project each cuboid onto the ground along the light direction.
function daylight() {
  const size = 1536,
    scale = size / 32
  const heights = new Uint8Array(size * size)
  const shadow = new THREE.DataTexture(heights, size, size, THREE.RedFormat)
  shadow.needsUpdate = true
  function cast(x: number, y: number, z: number, w: number, h: number, d: number) {
    const u = (x - w / 2 + 16) * scale,
      v = (z + d / 2 + 16) * scale
    const top = (y + h / 2) * scale,
      base = (y - h / 2) * scale
    const left = Math.floor(u - 0.48 * top),
      right = u + w * scale - 0.48 * base
    const far = Math.floor(v - d * scale + 0.72 * base),
      near = v + 0.72 * top
    for (let j = far; j < near; j++)
      for (let i = left; i < right; i++) {
        const max = Math.min(
          top,
          (u + w * scale - i - 0.5) / 0.48,
          (j + 0.5 - v + d * scale) / 0.72,
        )
        if (max < base || i + 0.5 + 0.48 * max < u || j + 0.5 - 0.72 * max > v) continue
        const k = j * size + i
        heights[k] = Math.max(heights[k], Math.round((max / scale) * 51))
      }
  }
  return { shadow, cast }
}

function texture(ctx: CanvasRenderingContext2D) {
  const map = new THREE.CanvasTexture(ctx.canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.magFilter = THREE.NearestFilter
  return new THREE.MeshBasicMaterial({ map })
}

function floorPlan() {
  const rand = generator()
  const px = 64
  const ctx = paint(W * px, D * px)
  ctx.fillStyle = '#ae7244'
  ctx.fillRect(0, 0, W * px, D * px)
  for (let y = 0; y < D * px; y += 24) {
    for (let x = -Math.floor(rand() * 118); x < W * px; x += 128) {
      ctx.fillStyle = ['#eeb676', '#edb777', '#e8ad70', '#f2bd7d', '#ecb071'][
        Math.floor(rand() * 5)
      ]
      ctx.fillRect(x, y, 127, 23)
      ctx.fillStyle = '#ffe8a580'
      ctx.fillRect(x, y, 127, 2)
      for (let i = 0; i < 9; i++) {
        ctx.fillStyle = rand() > 0.5 ? '#fff2bd46' : '#9d492323'
        ctx.fillRect(
          x + Math.floor(rand() * 100),
          y + 3 + Math.floor(rand() * 18),
          Math.floor(rand() * 26),
          1 + Math.floor(rand() * 2),
        )
      }
    }
  }

  ctx.setTransform(px, 0, 0, px, halfWidth * px, halfDepth * px)
  // Brass plugs mark four-metre grid intersections in the boards.
  for (let x = -halfWidth + 4; x < halfWidth; x += 4)
    for (let z = -halfDepth + 4; z < halfDepth; z += 4) {
      ctx.fillStyle = '#a96335'
      ctx.fillRect(x - 0.064, z - 0.064, 0.128, 0.128)
      ctx.fillStyle = '#ffe49a'
      ctx.fillRect(x - 0.046, z - 0.046, 0.092, 0.092)
    }
  // Dappled daylight from the six big windows.
  ctx.save()
  ctx.transform(1, 0, -0.49, 1, -3.92, 0)
  const sun = ctx.createLinearGradient(0, -8, 0, 6)
  sun.addColorStop(0, '#fffde1a8')
  sun.addColorStop(1, '#ffea8606')
  ctx.fillStyle = sun
  for (const side of [-1, 1])
    for (let i = 0; i < 3; i++) {
      const x = side * (3.1 + 1.77 * i)
      for (const offset of [-0.83, 0.025]) {
        ctx.fillRect(x + offset, -7.9, 0.8, 3.85)
        ctx.fillRect(x + offset, -3.9, 0.8, 6.5)
      }
    }
  ctx.restore()
  function mat(x: number, z: number, w: number, d: number, c: string, edge: string) {
    ctx.fillStyle = '#88432750'
    ctx.fillRect(x - w / 2 + 0.05, z - d / 2 + 0.04, w, d)
    ctx.fillStyle = c
    ctx.fillRect(x - w / 2, z - d / 2, w, d)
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
  mat(-9.66, 0.34, 4.06, 4.34, '#3e9195', '#d0efc3')
  mat(9.46, 4.5, 3.98, 4.04, '#e37550', '#ffe2a0')
  mat(0, 6.75, 3.33, 1.52, '#326d71', '#b4f1d0')
  ctx.font = 'bold .56px monospace'
  ctx.textAlign = 'center'
  ctx.fillStyle = white
  ctx.fillText('WELCOME', 0, 6.96)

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
  shadow(10.9, -1.65, 1.7, 5.05)
  shadow(9.45, 4.5, 1.65, 1.4)
  for (const side of [-1, 1]) shadow(9.45, 4.5 + side * 1.119, 0.57, 0.57)
  shadow(0, -8, 24, 1.2)
  shadow(-12, 0, 0.7, 16)
  shadow(12, 0, 0.7, 16)
  return texture(ctx)
}

function sky() {
  const ctx = drawSky()
  const map = new THREE.CanvasTexture(ctx)
  map.colorSpace = THREE.SRGBColorSpace
  map.magFilter = THREE.NearestFilter
  return map
}

function skyline() {
  const rand = generator()
  const ctx = paint(144, 76)
  const grad = ctx.createLinearGradient(0, 0, 0, 70)
  grad.addColorStop(0, '#6bc7ff')
  grad.addColorStop(0.65, '#c5f3ff')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 144, 76)
  for (let i = 0; i < 10; i++) {
    const x = Math.floor(rand() * 145),
      y = Math.floor(rand() * 34)
    ctx.fillStyle = '#ffffffcf'
    ctx.fillRect(x, y, 23, 4)
    ctx.fillRect(x + 6, y - 3, 13, 4)
    ctx.fillRect(x + 9, y - 5, 7, 2)
  }
  for (let row = 0; row < 2; row++) {
    for (let x = -5; x < 144; x += 15) {
      const y = Math.floor(24 + rand() * 25) + row * 15
      ctx.fillStyle = row ? '#75b1d1' : '#9ad6ea'
      ctx.fillRect(x, y, 14, 72 - y)
      ctx.fillRect(x + 2, y - 3, 6, 3)
      ctx.fillStyle = '#d4f2f7'
      for (let a = x + 2; a < x + 13; a += 4)
        for (let b = y + 2; b < 70; b += 5) ctx.fillRect(a, b, 2, 3)
    }
  }
  for (let i = 0; i < 45; i++) {
    const x = Math.floor(rand() * 152) - 8,
      y = 55 + Math.floor(rand() * 16)
    ctx.fillStyle = ['#75b6a2', '#94d5a8', '#b3e098'][i % 3]
    ctx.fillRect(x, y, 12, 16)
    ctx.fillRect(x + 3, y - 3, 6, 3)
  }
  for (let x = 0; x < 144; x += 37) {
    ctx.fillStyle = '#ffffff47'
    for (let i = 0; i < 76; i++) ctx.fillRect(x + Math.floor((72 - i) / 3), i, 3, 1)
  }
  return cutaway(texture(ctx))
}

// All opaque cuboids are baked into one vertex-coloured mesh. The palette
// encodes a consistent warm key light and cool shade without shadow maps.
export function buildOffice(scene: THREE.Scene) {
  const sun = daylight()
  scene.background = sky()
  scene.add(new THREE.HemisphereLight(0xfff2cc, 0xe2c6b3, 2.4))
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), cutaway(floorPlan(), sun.shadow))
  floor.rotation.x = -Math.PI / 2
  scene.add(floor)
  const cube = new THREE.BoxGeometry()
  const vert = cube.attributes.position
  const normal = cube.attributes.normal
  const p: number[] = [],
    colors: number[] = [],
    index: number[] = []
  const rand = generator()
  const pick = () => accents[Math.floor(rand() * accents.length)]
  const color = new THREE.Color()
  let castShadows = true
  function box(x: number, y: number, z: number, w: number, h: number, d: number, c: string) {
    if (castShadows && y > 0) sun.cast(x, y, z, w, h, d)
    const offset = p.length / 3
    color.set(c)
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
    const b = (u: number, v: number, a: number, w: number, h: number, d: number, col: string) =>
      box(x + u * s, y + v * s, z + a * s, w * s, h * s, d * s, col)
    b(0, 0.26, 0, 0.52, 0.52, 0.52, c)
    b(0, 0.5, 0, 0.62, 0.13, 0.62, c)
    b(0, 0.57, 0, 0.52, 0.03, 0.52, '#704329')
    b(0, 0.98, 0, 0.07, 0.88, 0.07, '#447144')
    const greens = ['#1d8460', '#3aaa65', '#87ce50', '#52bc65', '#98d659']
    for (let i = 0; i < 13; i++) {
      const angle = i * 2.4
      const t = 0.72 + i * 0.063
      const col = greens[(i * 3 + (i > 6 ? 1 : 0)) % greens.length]
      for (let l = 0; l < 3; l++) {
        const r = 0.1 + l * (0.17 - i * 0.006)
        b(Math.cos(angle) * r, t + l * 0.097, Math.sin(angle) * r, 0.235, 0.175, 0.235, col)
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
  function shelves(x: number, z: number) {
    box(x, 1.12, z, 3.1, 2.24, 0.62, walnut)
    for (let row = 0; row < 4; row++) {
      const y = 0.14 + row * 0.53
      box(x, y, z + 0.17, 3.1, 0.085, 0.72, oak)
      for (let i = -1; i <= 1; i++) {
        const u = x + i * 0.98
        box(u - 0.49, y + 0.22, z + 0.27, 0.07, 0.53, 0.48, oak)
        if ((row + i) % 3) books(u - 0.36, y + 0.045, z + 0.38, 4 + Math.floor(rand() * 4))
        else box(u, y + 0.21, z + 0.35, 0.72, 0.31, 0.3, row % 2 ? mint : white)
      }
      box(x + 1.48, y + 0.22, z + 0.27, 0.07, 0.53, 0.48, oak)
    }
    box(x, 2.24, z + 0.12, 3.2, 0.1, 0.85, oak)
    pot(x - 0.87, 2.29, z, 0.61, '#e37d48')
  }
  function mug(x: number, y: number, z: number, c: string) {
    box(x, y + 0.095, z, 0.16, 0.19, 0.16, c)
    box(x, y + 0.19, z, 0.116, 0.01, 0.116, walnut)
    box(x + 0.1, y + 0.1, z, 0.075, 0.085, 0.03, c)
  }

  box(0, -0.23, 0, W + 0.3, 0.45, D + 0.25, walnut)
  box(0, -0.085, 0, W + 0.38, 0.14, D + 0.34, oak)
  castShadows = false
  box(0, 2.06, -8.11, W + 0.3, 4.12, 0.24, '#ffe8b4')
  box(0, 0.32, -7.95, W, 0.64, 0.16, wood)
  box(0, 4.12, -8, W + 0.4, 0.2, 0.4, walnut)
  for (const s of [-1, 1]) {
    box(s * 12.1, 0.48, 0, 0.24, 0.96, 16, '#ffe6b2')
    box(s * 12.1, 1, 0, 0.32, 0.12, 16, oak)
    const x = s * 4.87
    const window = new THREE.Mesh(new THREE.PlaneGeometry(5.65, 3.02), skyline())
    window.position.set(x, 2.23, -7.97)
    scene.add(window)
    box(x, 0.71, -7.8, 5.97, 0.18, 0.53, oak)
    box(x, 3.79, -7.8, 5.97, 0.18, 0.48, white)
    box(x, 2.81, -7.9, 5.68, 0.08, 0.12, silk)
    for (let i = -3; i <= 3; i++) {
      const thick = i % 2 ? 0.13 : 0.07
      box(x + i * 0.94, 2.24, -7.85, thick, 3.02, 0.18, white)
    }
    for (const u of [1.93, 7.84, 11.72]) box(s * u, 2, -7.8, 0.21, 4, 0.48, walnut)
    print(s * 9.74 + s * 0.285, -7.918, s === 1)
    ivy(s * 7.49 - 0.198, 3.9, -7.517)
    ivy(s * 2.289 - 0.198, 3.9, -7.517)
    castShadows = true
    shelves(s * 9.79, -7.71)
    castShadows = false
    pot(x + 0.4, 0.8, -7.77, 0.44)
    pot(x + 0.86, 0.8, -7.77, 0.32, wood)
  }
  // Central noticeboard with postcards and a wall clock.
  box(0, 1.95, -7.89, 2.78, 1.52, 0.26, walnut)
  box(0, 1.95, -7.74, 2.6, 1.35, 0.045, '#de9961')
  for (let i = 0; i < 7; i++) {
    const x = -1.01 + (i % 4) * 0.62 + rand() * 0.12
    const y = 2.24 - Math.floor(i / 4) * 0.55 + rand() * 0.07
    box(x, y, -7.7, 0.35, 0.46, 0.02, i % 2 ? white : pick())
    box(x, y + 0.17, -7.68, 0.05, 0.05, 0.04, '#cf5230')
    for (let j = 0; j < 3; j++) box(x, y - 0.09 * j, -7.675, 0.21, 0.025, 0.01, '#a3826b')
  }
  for (let i = -4; i <= 4; i++) {
    const w = i === 0 ? 0.98 : Math.sqrt(1 - i * i * 0.05)
    box(0, 3.34 + i * 0.1, -7.77, w, 0.1, 0.2, ink)
    if (Math.abs(i) < 4) box(0, 3.34 + i * 0.1, -7.66, w - 0.2, 0.1, 0.035, white)
  }
  box(0, 3.48, -7.61, 0.045, 0.3, 0.04, ink)
  box(0.1, 3.34, -7.61, 0.24, 0.05, 0.04, ink)
  castShadows = true
  box(0, 0.44, -7.52, 3, 0.88, 0.74, wood)
  box(0, 0.88, -7.52, 3.1, 0.12, 0.88, oak)
  for (const i of [-1, 0, 1]) {
    box(i, 0.47, -7.12, 0.95, 0.6, 0.08, white)
    box(i, 0.67, -7.04, 0.21, 0.045, 0.07, walnut)
  }
  books(-1.2, 0.94, -7.46, 5)
  pot(1, 0.94, -7.42, 0.53)
  for (const [x, z] of plants) pot(x, 0, z, 1 + rand() * 0.22, rand() > 0.5 ? white : '#e27b4f')

  function chair(x: number, z: number, side: number, c: string) {
    for (const offset of [-1, 1]) {
      box(x, 0.13, z + offset * 0.23, 0.56, 0.06, 0.09, ink)
      for (const k of [-1, 1]) box(x + k * 0.25, 0.066, z + offset * 0.23, 0.11, 0.11, 0.115, ink)
    }
    box(x, 0.13, z, 0.09, 0.08, 0.51, ink)
    box(x, 0.3, z, 0.14, 0.37, 0.14, '#4b6681')
    box(x, 0.51, z, 0.68, 0.16, 0.64, c)
    box(x, 0.44, z, 0.62, 0.08, 0.59, ink)
    box(x, 0.69, z + 0.35 * side, 0.28, 0.41, 0.12, ink)
    box(x, 0.92, z + 0.33 * side, 0.65, 0.56, 0.14, c)
    box(x, 1.21, z + 0.33 * side, 0.54, 0.05, 0.14, c)
    for (let i = 0; i < 3; i++)
      box(x, 0.895 + i * 0.065, z + 0.41 * side, 0.4, 0.022, 0.026, '#326196')
    for (const k of [-1, 1]) {
      box(x + k * 0.314, 0.63, z, 0.065, 0.34, 0.065, ink)
      box(x + k * 0.314, 0.8, z, 0.103, 0.067, 0.39, ink)
    }
  }

  function monitor(x: number, z: number, side: number) {
    box(x, 0.905, z, 0.4, 0.035, 0.32, '#445065')
    box(x, 1.08, z, 0.12, 0.34, 0.1, '#526581')
    box(x, 1.38, z, 0.94, 0.58, 0.092, '#283250')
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
    box(x, 0.913, z + 0.373 * side, 0.61, 0.055, 0.205, '#8793ac')
    for (let row = -1; row <= 1; row++)
      for (let i = -4; i <= 4; i++)
        box(x + i * 0.064, 0.951, z + 0.373 * side + row * 0.059, 0.053, 0.031, 0.049, silk)
    box(x + 0.452 * side, 0.923, z + 0.39 * side, 0.117, 0.065, 0.16, silk)
  }
  for (const { x, z, width, seatsPerSide: n } of islands) {
    for (const side of [-1, 1]) {
      const leg = x + side * (width / 2 - 0.14)
      box(leg, 0.43, z, 0.15, 0.82, 1.64, white)
      box(leg, 0.04, z, 0.23, 0.08, 1.66, ink)
      box(x, 0.82, z + side * 0.47, width, 0.15, 0.93, '#f4c184')
      box(x, 0.729, z + side * 0.43, width - 0.26, 0.1, 0.79, white)
      box(x, 0.887, z + side * 0.92, width, 0.02, 0.031, '#ffe295')
      for (let i = 0; i < n; i++) {
        const u = x + (width / n) * (i + 0.5 - n / 2)
        const c = i === 1 ? '#63b2cd' : '#508ac1'
        chair(u, z + side * 1.27, side, c)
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
    box(x, 1.14, z, width, 0.53, 0.066, '#638996')
    box(x, 1.42, z, width, 0.052, 0.084, '#d6dee4')
    for (const side of [-1, 1]) {
      const u = x + side * (width / 2 - 0.21)
      pot(u, 0.9, z + side * 0.22, 0.426, '#e4a44c')
    }
  }

  // Sofas, cushions and an open book on the coffee table.
  function sofa(x: number, z: number, north: boolean, c: string, shade: string) {
    function part(a: number, b: number, d: number, w: number, h: number, l: number, col: string) {
      if (north) box(x + a, b, z + d, w, h, l, col)
      else box(x - d, b, z + a, l, h, w, col)
    }
    part(0, 0.2, 0, 3.27, 0.25, 1.14, walnut)
    part(0, 0.36, 0, 3.39, 0.25, 1.33, shade)
    part(0, 0.64, 0.52, 3.29, 0.38, 0.21, walnut)
    part(0, 0.72, 0.629, 3.28, 0.124, 0.075, wood)
    for (let i = -6; i <= 6; i++) part(i * 0.244, 0.98, 0.633, 0.112, 0.613, 0.063, oak)
    for (let i = -1; i <= 1; i++) {
      part(i, 0.61, -0.14, 0.983, 0.32, 1.09, c)
      part(i, 0.745, -0.14, 0.945, 0.119, 1.043, '#ffa675')
      part(i, 0.55, -0.692, 0.95, 0.037, 0.027, '#ffb287')
      part(i, 0.899, 0.46, 0.99, 0.92, 0.321, c)
      part(i, 1.38, 0.46, 0.955, 0.07, 0.28, '#ffb577')
      for (const k of [-1, 1]) part(i + 0.23 * k, 1.135, 0.297, 0.064, 0.066, 0.02, shade)
    }
    for (const side of [-1, 1]) {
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
    }
  }
  sofa(-10.87, 0.2, false, '#f28958', '#d65b4e')
  sofa(-9.7, 3.85, true, '#ff9660', '#ce6050')
  for (const i of [-1, 1])
    for (const j of [-1, 1]) box(-9 + i * 0.36, 0.29, 0.2 + j * 0.83, 0.083, 0.58, 0.089, walnut)
  box(-9, 0.566, 0.2, 1.05, 0.13, 2.12, oak)
  box(-9, 0.65, 0.41, 0.69, 0.05, 0.53, ink)
  box(-9, 0.68, 0.41, 0.644, 0.031, 0.465, silk)
  box(-9, 0.699, 0.41, 0.023, 0.015, 0.454, wood)
  for (let i = -2; i <= 2; i++)
    for (const side of [-1, 1])
      box(-9 + side * 0.165, 0.704, 0.41 + i * 0.074, 0.21, 0.016, 0.02, '#8a7c62')
  mug(-8.9, 0.63, 0.978, mint)
  pot(-9, 0.64, -0.395, 0.38)

  // Coffee counter, espresso machine and two stools.
  box(11.17, 0.51, -1.65, 1.45, 1.01, 5.06, '#9b6645')
  for (let i = 0; i < 25; i++) box(10.43, 0.5, -4 + i * 0.2, 0.14, 0.94, 0.099, wood)
  box(11.14, 1.04, -1.65, 1.64, 0.14, 5.19, white)
  box(11.26, 1.65, -2.91, 0.97, 1.08, 1.49, ink)
  box(10.81, 1.25, -2.91, 0.66, 0.14, 1.29, '#7584a8')
  box(10.87, 2.06, -2.91, 0.87, 0.31, 1.44, '#c9d6dd')
  for (const i of [-1, 1]) {
    box(10.69, 1.83, -2.91 + i * 0.35, 0.21, 0.19, 0.24, ink)
    mug(10.635, 1.33, -2.91 + i * 0.35, white)
    box(10.396, 2.1, -2.91 + i * 0.35, 0.063, 0.098, 0.14, i === 1 ? mint : '#ff6456')
    box(11.13, 1.45, -1.38 + i * 0.24, 0.32, 0.66, 0.35, walnut)
    box(11.13, 1.8, -1.38 + i * 0.24, 0.36, 0.1, 0.39, oak)
    box(10.96, 1.45, -1.38 + i * 0.24, 0.02, 0.23, 0.23, white)
  }
  pot(11.2, 1.12, 0.34, 0.65)
  mug(10.65, 1.11, -0.36, '#ffc948')
  for (const z of [-1.35, 0.02]) {
    box(10.02, 0.32, z, 0.45, 0.64, 0.45, walnut)
    box(10.02, 0.67, z, 0.68, 0.15, 0.68, '#ffb44e')
  }
  box(9.45, 0.46, 4.5, 0.3, 0.86, 0.3, walnut)
  box(9.45, 0.889, 4.5, 1.89, 0.13, 1.54, oak)
  for (const side of [-1, 1]) {
    chair(9.45, 4.5 + side * 1.119, side, '#55b6a4')
    mug(9.08, 0.952, 4.5 + side * 0.438, pick())
  }
  pot(9.69, 0.954, 4.49, 0.414)
  // Cut-away front wall and threshold.
  for (const side of [-1, 1]) {
    box(side * 6.915, 0.3, 8, 10.18, 0.6, 0.22, wood)
    box(side * 6.915, 0.62, 8, 10.18, 0.095, 0.28, oak)
    box(side * 1.79, 0.615, 8, 0.3, 1.24, 0.33, walnut)
    box(side * 1.79, 1.23, 8, 0.355, 0.1, 0.4, oak)
  }
  box(0, 0.021, 8, 3.39, 0.042, 0.34, white)

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(index)
  scene.add(
    new THREE.Mesh(
      geometry,
      cutaway(new THREE.MeshBasicMaterial({ vertexColors: true }), sun.shadow),
    ),
  )
}

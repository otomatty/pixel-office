import * as THREE from 'three'
import { drawAvatar } from './avatar'
import { createLens } from './lens'
import { buildOffice } from './environment'
import type { createLighting } from './lighting'
import { canWalk, floorHeight, halfWidth, halfDepth } from './layout'
import { defaultSettings, type Player, type Position, type Settings } from './types'

const controls = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'KeyQ',
  'KeyE',
  'KeyR',
  'KeyF',
])
const presence = { ok: '話しかけて OK', focus: '集中中', away: '離席' }
const step = Math.PI / 4
const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const { clamp, lerp, degToRad } = THREE.MathUtils
type Point = { x: number; z: number }
type Lighting = ReturnType<typeof createLighting>
type Direction = 0 | 1 | 2 | 3
const poseDirection = (orientation: number, yaw: number) =>
  ((Math.round(angle(orientation - yaw) / (2 * step)) + 4) % 4) as Direction

// The keyboard and point-and-click routes share the same padded collision map.
// Sample short segments too, so a low frame rate can't skip through a desk.
function clear(a: Point, b: Point) {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.075))
  for (let i = 1; i <= n; i++) {
    if (!canWalk(lerp(a.x, b.x, i / n), lerp(a.z, b.z, i / n))) return false
  }
  return true
}

function route(start: Point, end: Point): Point[] {
  if (!canWalk(end.x, end.z)) return []
  if (clear(start, end)) return [end]
  // Flood fill on a quarter-metre grid, then shortcut visible waypoints.
  const width = 8 * halfWidth
  const size = width * 8 * halfDepth
  const point = (index: number) => ({
    x: (index % width) / 4 - halfWidth,
    z: Math.floor(index / width) / 4 - halfDepth,
  })
  const index =
    Math.round((start.z + halfDepth) * 4) * width + Math.round((start.x + halfWidth) * 4)
  const previous = new Int32Array(size).fill(-1)
  previous[index] = index
  const queue = [index]
  for (let head = 0; head < queue.length; head++) {
    let current = queue[head]
    const from = head === 0 ? start : point(current)
    if (Math.hypot(end.x - from.x, end.z - from.z) < 0.4 && clear(from, end)) {
      const path = [end]
      while (current !== index) {
        const parent = previous[current]
        if (!clear(parent === index ? start : point(parent), path[0])) path.unshift(point(current))
        current = parent
      }
      return path
    }
    for (const next of [current + 1, current - 1, current + width, current - width]) {
      if (previous[next] !== -1 || !clear(from, point(next))) continue
      previous[next] = current
      queue.push(next)
    }
  }
  return []
}

// Clamp a copy of the walkable surface to a small patch under the feet.
// This splits the ring and shadow across treads even at inside corners.
function groundMarker(floor: THREE.BufferGeometry, mine: boolean) {
  const marker = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { mine: { value: mine } },
    vertexShader: `
      varying vec2 delta;
      void main(){
        vec3 foot = modelMatrix[3].xyz;
        delta = clamp(position.xz - foot.xz, -.68, .68);
        vec3 local = vec3(delta.x,position.y - foot.y + .018,delta.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(local,1.);
      }`,
    fragmentShader: `
      varying vec2 delta;
      uniform bool mine;
      void main() {
        float radius = length(delta);
        float shadow = length(delta / vec2(.39,.245));
        float aa = min(.04, fwidth(radius)*.5);
        float ring = 1. - smoothstep(.04-aa,.04+aa,abs(radius-.61));
        gl_FragColor = vec4(.059,.018,.04,.34*(1.-smoothstep(.30,1.,shadow)));
        if (mine && ring > 0.) gl_FragColor = vec4(.017,.708,1.,ring);
        #include <colorspace_fragment>
      }`,
  })
  return new THREE.Mesh(floor.clone(), marker)
}

class Character {
  readonly label = document.createElement('button')
  readonly status = document.createElement('span')
  readonly reaction = document.createElement('span')
  readonly group = new THREE.Group()
  readonly sprite = new THREE.Mesh(
    new THREE.PlaneGeometry(1.36, 1.7),
    new THREE.MeshBasicMaterial({ alphaTest: 0.5, alphaToCoverage: true }),
  )
  private readonly textures = new Map<number, THREE.CanvasTexture>()
  private appearance = ''
  private timer?: number
  private gait = 0
  private readonly shadow: ReturnType<Lighting['attachActor']>

  constructor(
    public player: Player,
    readonly mine: boolean,
    floor: THREE.BufferGeometry,
    private readonly lighting: Lighting,
    host: HTMLElement,
    select: (id: string) => void,
  ) {
    this.group.position.set(player.x, floorHeight(player.x, player.z), player.z)
    this.sprite.position.y = 0.84
    this.shadow = lighting.attachActor(this.sprite)
    this.group.add(this.sprite, groundMarker(floor, mine))
    // Keep the local sprite on top if two people share an exact spawn point.
    if (mine) this.sprite.renderOrder = 1
    this.label.type = 'button'
    this.label.className = mine ? 'nameplate self' : 'nameplate'
    this.label.append(this.status, document.createTextNode(''))
    this.label.onclick = () => select(this.player.id)
    this.reaction.className = 'reaction'
    this.reaction.hidden = true
    host.append(this.label, this.reaction)
    this.sync(player)
  }

  private clearTextures() {
    for (const map of this.textures.values()) map.dispose()
    this.textures.clear()
    this.sprite.material.map = null
  }

  sync(p: Player) {
    this.player = p
    const key = JSON.stringify(p.avatar)
    if (this.appearance !== key) {
      this.clearTextures()
      this.appearance = key
    }
    if (this.label.lastChild!.textContent !== p.name) this.label.lastChild!.textContent = p.name
    this.label.classList.toggle('speaking', p.speaking)
    const status = 'status ' + p.presence
    if (this.status.className !== status) this.status.className = status
    const title = p.name + ' · ' + presence[p.presence]
    if (this.label.title !== title) this.label.title = title
  }

  react(emoji: string) {
    clearTimeout(this.timer)
    this.reaction.textContent = emoji
    this.reaction.hidden = false
    this.timer = window.setTimeout(() => {
      this.reaction.hidden = true
    }, 2700)
  }

  draw(yaw: number, pitch: number, dt: number) {
    const p = this.player
    const pos = this.group.position
    const d = Math.hypot(p.x - pos.x, p.z - pos.z)
    const moving = d > 0.001 && d < 2
    const t = this.mine || !moving ? 1 : 1 - Math.exp(-19 * dt)
    pos.x = lerp(pos.x, p.x, t)
    pos.z = lerp(pos.z, p.z, t)
    pos.y = floorHeight(pos.x, pos.z)
    // Keep the sprite upright in world space. Compensate foreshortening
    // at high viewing angles so facial features stay legible.
    this.sprite.rotation.y = yaw
    this.sprite.scale.y = Math.min(1.55, 1 / Math.cos(pitch))
    this.sprite.position.y = 0.84 * this.sprite.scale.y
    const { slope, avatarTint } = this.lighting
    const direction = poseDirection(p.dir, yaw)
    const casting = poseDirection(p.dir, Math.atan2(slope.x, slope.y))
    this.gait = moving ? this.gait + d * t : 0
    const frame = Math.floor(this.gait / 0.32) % 4
    // Share pose textures when the camera and light see the same side.
    for (const [key, map] of this.textures) {
      const facing = Math.floor(key / 4)
      if (facing !== direction && facing !== casting) {
        map.dispose()
        this.textures.delete(key)
      }
    }
    this.sprite.material.color.copy(avatarTint)
    this.sprite.material.map = this.pose(direction, frame)
    this.shadow.update(pos, this.pose(casting, frame))
    return moving
  }

  private pose(direction: Direction, frame: number) {
    const key = direction * 4 + frame
    let texture = this.textures.get(key)
    if (!texture) {
      texture = new THREE.CanvasTexture(drawAvatar(this.player.avatar, direction, frame))
      texture.colorSpace = THREE.SRGBColorSpace
      texture.minFilter = THREE.LinearMipmapLinearFilter
      texture.magFilter = THREE.NearestFilter
      texture.generateMipmaps = true
      this.textures.set(key, texture)
    }
    return texture
  }

  destroy() {
    clearTimeout(this.timer)
    this.label.remove()
    this.reaction.remove()
    this.shadow.dispose()
    this.group.removeFromParent()
    this.group.traverse((part) => {
      if (part instanceof THREE.Mesh) {
        part.geometry.dispose()
        part.material.dispose()
      }
    })
    this.clearTextures()
  }
}

const lowScale = 0.65

// On software WebGL the first full-size frame can block input for seconds,
// before the adaptive scale has any movement samples. Start at the existing
// low preset there and let auto quality increase it if frames are fast.
function initialScale(renderer: THREE.WebGLRenderer) {
  const gl = renderer.getContext()
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  if (!info) return 1
  const driver = gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
  const software =
    /SwiftShader|llvmpipe|softpipe|software rasterizer|Microsoft Basic Render Driver/i
  return software.test(driver) ? lowScale : 1
}

export class OfficeView {
  private readonly renderer = new THREE.WebGLRenderer()
  private readonly scene = new THREE.Scene()
  private readonly office = buildOffice(this.scene)
  private readonly lens = createLens(this.office.lighting)
  private readonly camera = new THREE.PerspectiveCamera(22, 1, 0.1, 110)
  private readonly target = new THREE.Vector3()
  private readonly characters = new Map<string, Character>()
  private readonly keys = new Set<string>()
  private readonly controller = new AbortController()
  private readonly resize = new ResizeObserver(() => this.refresh())
  private readonly ray = new THREE.Raycaster()
  private readonly self: Player
  private readonly settings: Settings
  private readonly host: HTMLElement
  private readonly onMove: (p: Position) => void
  private readonly onSettings: () => void
  private readonly onSelect: (id: string) => void
  private yaw: number
  private pitch: number
  private distance: number
  private waypoints: Point[] = []
  private lastTime = 0
  private lastSent = 0
  private pending = false
  private request = 0
  private lightTimer?: number
  private autoScale = initialScale(this.renderer)
  private sampleTime = 0
  private samples = 0

  constructor(
    host: HTMLElement,
    self: Player,
    settings: Settings,
    onMove: (p: Position) => void,
    onSettings: () => void,
    onSelect: (id: string) => void,
  ) {
    this.host = host
    this.self = self
    this.settings = settings
    this.onMove = onMove
    this.onSettings = onSettings
    this.onSelect = onSelect
    this.yaw = settings.yaw
    this.pitch = settings.pitch
    this.distance = settings.distance
    this.target.set(self.x, floorHeight(self.x, self.z) + 0.75, self.z)
    const canvas = this.renderer.domElement
    canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;cursor:grab'
    canvas.setAttribute('aria-label', 'オフィスのフロア')
    host.append(canvas)
    this.resize.observe(host)
    this.bindControls(canvas)
    this.updateTime()
    this.refresh()
    this.sync([self])
  }

  sync(players: Player[]) {
    const ids = new Set(players.map((p) => p.id))
    for (const [id, c] of this.characters) {
      if (!ids.has(id)) {
        c.destroy()
        this.characters.delete(id)
      }
    }
    for (const p of players) {
      const c = this.characters.get(p.id)
      if (c) c.sync(p)
      else {
        const member = new Character(
          p,
          p.id === this.self.id,
          this.office.floor.mesh.geometry,
          this.office.lighting,
          this.host,
          this.onSelect,
        )
        this.characters.set(p.id, member)
        this.scene.add(member.group)
      }
    }
    this.invalidate()
  }

  react(id: string, emoji: string) {
    this.characters.get(id)?.react(emoji)
    this.invalidate()
  }

  refresh() {
    const w = this.host.clientWidth,
      h = this.host.clientHeight
    if (!w || !h) return
    const scale = {
      low: lowScale,
      mid: 1,
      high: Math.min(2, Math.max(1.5, devicePixelRatio)),
      auto: this.autoScale,
    }
    // Bound the full-resolution color and depth textures on large displays.
    const maxScale = Math.sqrt((3840 * 2160) / (w * h))
    this.renderer.setDrawingBufferSize(w, h, Math.min(scale[this.settings.quality], maxScale))
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.invalidate()
  }

  relocate(x: number, z: number) {
    this.waypoints = []
    this.keys.clear()
    this.pending = false
    Object.assign(this.self, { x, z })
    this.invalidate()
  }

  zoom(delta: number) {
    this.settings.distance = clamp(this.settings.distance + delta, 8, 60)
    this.changed()
  }

  reset() {
    const { yaw, pitch, distance } = defaultSettings
    Object.assign(this.settings, { yaw, pitch, distance })
    this.changed()
  }

  private changed() {
    this.onSettings()
    this.invalidate()
  }

  // Sleep between local minute boundaries. Resample the clock on wake
  // instead of accumulating drift after a hidden tab or a suspended laptop.
  private updateTime = () => {
    window.clearTimeout(this.lightTimer)
    if (document.hidden || this.controller.signal.aborted) return
    const now = new Date()
    this.office.setTime(now.getHours() * 60 + now.getMinutes())
    this.invalidate()
    this.lightTimer = window.setTimeout(this.updateTime, 60000 - (now.getTime() % 60000))
  }

  private bindControls(canvas: HTMLCanvasElement) {
    const signal = this.controller.signal
    const editable = () =>
      document.activeElement?.matches('input,textarea,select,[contenteditable=true]') ||
      document.querySelector('dialog[open],[aria-modal=true]:not([hidden])')
    window.addEventListener(
      'keydown',
      (e) => {
        if (!controls.has(e.code) || e.ctrlKey || e.metaKey || e.altKey || editable()) return
        e.preventDefault()
        if (e.code === 'KeyQ' || e.code === 'KeyE') {
          if (!e.repeat) {
            this.settings.yaw = angle(this.settings.yaw + (e.code === 'KeyQ' ? -step : step))
            this.changed()
          }
        } else {
          // Don't lose a short key tap between two animation frames.
          const first = !this.keys.size
          this.keys.add(e.code)
          this.waypoints = []
          if (first) this.walk(1 / 60)
          this.invalidate()
        }
      },
      { signal },
    )
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), { signal })
    let drag: { x: number; y: number; yaw: number; moved: boolean } | undefined
    const stop = () => {
      this.keys.clear()
      this.waypoints = []
      drag = undefined
      canvas.style.cursor = 'grab'
      if (this.pending) this.send()
    }
    window.addEventListener('blur', stop, { signal })
    document.addEventListener(
      'focusin',
      () => {
        if (editable()) stop()
      },
      { signal },
    )
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) {
          stop()
          cancelAnimationFrame(this.request)
          this.request = this.lastTime = 0
        }
        this.updateTime()
      },
      { signal },
    )
    canvas.addEventListener(
      'webglcontextrestored',
      () => {
        this.updateTime()
        this.refresh()
      },
      { signal },
    )
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        this.zoom(clamp(e.deltaY * (e.deltaMode === 0 ? 0.016 : 0.5), -5, 5))
      },
      { signal, passive: false },
    )
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0) return
        canvas.setPointerCapture(e.pointerId)
        drag = { x: e.clientX, y: e.clientY, yaw: this.settings.yaw, moved: false }
        canvas.style.cursor = 'grabbing'
      },
      { signal },
    )
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (!drag) return
        if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return
        drag.moved = true
        this.settings.yaw = angle(drag.yaw - (e.clientX - drag.x) * 0.009)
        this.changed()
      },
      { signal },
    )
    canvas.addEventListener('pointercancel', stop, { signal })
    canvas.addEventListener(
      'pointerup',
      (e) => {
        if (!drag) return
        canvas.style.cursor = 'grab'
        if (!drag.moved) this.pick(e.clientX, e.clientY)
        drag = undefined
      },
      { signal },
    )
  }

  private pick(x: number, y: number) {
    const bounds = this.renderer.domElement.getBoundingClientRect()
    const point = new THREE.Vector2(
      ((x - bounds.left) / bounds.width) * 2 - 1,
      1 - ((y - bounds.top) / bounds.height) * 2,
    )
    this.ray.setFromCamera(point, this.camera)
    const people = [...this.characters.values()]
    const hit = this.ray.intersectObjects(people.map((c) => c.sprite))[0]
    if (hit) {
      this.onSelect(people.find((c) => c.sprite === hit.object)!.player.id)
      return
    }
    const goal = this.office.floor.pick(this.ray.ray)
    if (goal) {
      this.waypoints = route(this.self, goal)
      this.invalidate()
    }
  }

  private send() {
    const { x, z, dir } = this.self
    this.pending = false
    this.lastSent = performance.now()
    this.onMove({ x, z, dir })
  }

  private walk(dt: number) {
    const p = this.self
    const key = (name: string, arrow?: string) =>
      Number(this.keys.has(name) || (!!arrow && this.keys.has(arrow)))
    const turn = key('KeyR') - key('KeyF')
    if (turn) {
      this.settings.pitch = clamp(this.settings.pitch + turn * 30 * dt, 15, 60)
      this.changed()
    }
    const dx = key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft')
    const dz = key('KeyS', 'ArrowDown') - key('KeyW', 'ArrowUp')
    const dest = this.waypoints[0]
    const prevX = p.x,
      prevZ = p.z
    const speed = dt * 4.4
    if (dest) {
      const d = Math.hypot(dest.x - p.x, dest.z - p.z)
      const t = d <= speed ? 1 : speed / d
      p.x = lerp(p.x, dest.x, t)
      p.z = lerp(p.z, dest.z, t)
      if (t === 1) this.waypoints.shift()
    } else if (dx || dz) {
      const dir = Math.atan2(dx, dz) + this.yaw
      const x = p.x + Math.sin(dir) * speed,
        z = p.z + Math.cos(dir) * speed
      if (clear(p, { x, z: p.z })) p.x = x
      if (clear(p, { x: p.x, z })) p.z = z
    }
    if (Math.hypot(p.x - prevX, p.z - prevZ) > 0.00001) {
      p.dir = Math.atan2(p.x - prevX, p.z - prevZ)
      this.pending = true
      if (performance.now() - this.lastSent >= 100) this.send()
    } else if (this.pending) this.send()
  }

  private positionCamera(dt: number) {
    const { distance, pitch, yaw } = this.settings
    const { x, z } = this.self
    const ease = 1 - Math.exp(-14 * dt)
    const approach = (from: number, to: number) =>
      Math.abs(to - from) < 0.001 ? to : lerp(from, to, ease)
    this.yaw = angle(approach(this.yaw, this.yaw + angle(yaw - this.yaw)))
    this.pitch = approach(this.pitch, pitch)
    this.distance = approach(this.distance, distance)
    const y = floorHeight(x, z) + 0.75
    this.target.y = approach(this.target.y, y)
    this.target.x = approach(this.target.x, x)
    this.target.z = approach(this.target.z, z)
    const elevation = degToRad(this.pitch)
    const radius = this.distance * Math.cos(elevation)
    this.camera.position.set(
      this.target.x + radius * Math.sin(this.yaw),
      this.target.y + this.distance * Math.sin(elevation),
      this.target.z + radius * Math.cos(this.yaw),
    )
    this.camera.lookAt(this.target)
    this.camera.updateMatrixWorld()
    return (
      this.target.x !== x ||
      this.target.y !== y ||
      this.target.z !== z ||
      this.pitch !== pitch ||
      this.distance !== distance ||
      Math.abs(angle(yaw - this.yaw)) > 0.00001
    )
  }

  private labels() {
    const width = this.host.clientWidth,
      height = this.host.clientHeight
    const used: { x: number; y: number; w: number }[] = []
    const projected = new THREE.Vector3()
    // Place self first, then move overlapping labels upwards in rows.
    for (const c of this.characters.values()) {
      projected.copy(c.group.position)
      projected.y += c.sprite.scale.y * 1.69
      projected.project(this.camera)
      const x = Math.round(((1 + projected.x) * width) / 2)
      let y = Math.round(((1 - projected.y) * height) / 2) - 4
      const w = Math.min(170, 36 + Array.from(c.player.name).length * 13)
      // Don't stack an unbounded column of names at a crowded spawn.
      // The member list still contains everyone, including off-screen people.
      const top = y - 3 * 31
      while (
        y >= top &&
        used.some((r) => Math.abs(x - r.x) < (r.w + w) / 2 + 3 && Math.abs(y - r.y) < 30)
      ) {
        y -= 31
      }
      const visible =
        y >= top &&
        projected.z <= 1 &&
        projected.z >= -1 &&
        x >= 0 &&
        x <= width &&
        y >= 24 &&
        y < height + 25
      c.label.hidden = !visible
      c.reaction.style.visibility = visible ? 'visible' : 'hidden'
      if (!visible) continue
      used.push({ x, y, w })
      c.label.style.left = c.reaction.style.left = x + 'px'
      c.label.style.top = y + 'px'
      c.reaction.style.top = y - 32 + 'px'
    }
  }

  private invalidate() {
    if (!this.request && !document.hidden && !this.controller.signal.aborted) {
      this.request = requestAnimationFrame(this.frame)
    }
  }

  private frame = (now: number) => {
    this.request = 0
    if (document.hidden) return
    const elapsed = this.lastTime ? (now - this.lastTime) / 1000 : 1 / 60
    const dt = clamp(elapsed, 0.001, 0.24)
    this.lastTime = now
    if (
      (this.keys.size || this.waypoints.length) &&
      document.querySelector('dialog[open],[aria-modal=true]:not([hidden])')
    ) {
      this.keys.clear()
      this.waypoints = []
    }
    this.walk(dt)
    let moving = this.positionCamera(dt)
    for (const c of this.characters.values()) {
      if (c.draw(this.yaw, degToRad(this.pitch), dt)) moving = true
    }
    this.labels()
    this.office.update(this.renderer, this.camera, this.self, this.distance)
    this.lens.render(this.renderer, this.scene, this.camera)
    // Stop completely when idle. Only count consecutive moving frames when
    // adapting resolution, never user think time or a background tab.
    if (moving || this.keys.size || this.waypoints.length || this.pending) {
      if (this.settings.quality === 'auto') {
        this.samples++
        this.sampleTime += elapsed
        if (this.sampleTime >= 1) {
          const fps = this.samples / this.sampleTime
          const next = clamp(
            this.autoScale + (fps < 43 ? -0.15 : fps > 57 ? 0.1 : 0),
            lowScale,
            Math.min(1.5, devicePixelRatio),
          )
          if (next !== this.autoScale) {
            this.autoScale = next
            this.refresh()
          }
          this.sampleTime = this.samples = 0
        }
      }
      this.invalidate()
    } else this.lastTime = 0
  }

  dispose() {
    this.controller.abort()
    window.clearTimeout(this.lightTimer)
    cancelAnimationFrame(this.request)
    this.resize.disconnect()
    for (const c of this.characters.values()) c.destroy()
    this.characters.clear()
    this.scene.traverse((part) => {
      if (part instanceof THREE.Mesh) {
        part.geometry.dispose()
        for (const material of [part.material].flat()) {
          material.map?.dispose()
          material.dispose()
        }
      }
    })
    this.lens.dispose()
    this.office.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}

import type { FrameMeter } from './metrics'
import { Armchair, PersonStanding, X } from 'lucide'
import { icon, tip } from './ui'
import * as THREE from 'three'
import { CameraOrbit } from './camera'
import { Character } from './character'
import { createLens } from './lens'
import { buildOffice } from './environment'
import { floorHeight } from './layout'
import { clear, route } from './navigation'
import { seatById, seats, seatedPosition, standingPosition, type Seat, type Point } from './seats'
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
const { clamp, lerp, degToRad } = THREE.MathUtils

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
  private readonly orbit: CameraOrbit
  private pitch: number
  private distance: number
  private waypoints: Point[] = []
  private destination?: Seat
  private waiting?: { seat: Seat; request: number }
  private sequence = 0
  private readonly seatAction = document.createElement('button')
  private readonly hint = document.createElement('span')
  private lastTime = 0
  private lastSent = 0
  private pending = false
  private request = 0
  private lightTimer?: number
  private autoScale = initialScale(this.renderer)
  private readonly software = this.autoScale === lowScale
  private sampleTime = 0
  private samples = 0
  private measure?: FrameMeter['record']

  constructor(
    host: HTMLElement,
    self: Player,
    settings: Settings,
    onMove: (p: Position) => void,
    onSettings: () => void,
    onSelect: (id: string) => void,
    private readonly requestSeat: (seat: string, request: number) => boolean,
  ) {
    this.host = host
    this.self = self
    this.settings = settings
    this.onMove = onMove
    this.onSettings = onSettings
    this.onSelect = onSelect
    this.orbit = new CameraOrbit(settings.yaw)
    settings.yaw = this.orbit.yaw
    this.pitch = settings.pitch
    this.distance = settings.distance
    this.target.set(self.x, floorHeight(self.x, self.z) + 0.75, self.z)
    const canvas = this.renderer.domElement
    canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;cursor:grab'
    canvas.setAttribute('aria-label', 'オフィスのフロア')
    this.seatAction.type = 'button'
    this.seatAction.className = 'seat-action btn'
    this.seatAction.onclick = () => this.toggleSeat()
    this.hint.className = 'seat-hint'
    this.hint.hidden = this.seatAction.hidden = true
    host.append(canvas, this.seatAction, this.hint)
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
    this.positionsChanged()
  }

  // Characters reference the live roster. Movement only needs a new frame,
  // not another avatar comparison and DOM update for every member.
  positionsChanged() {
    if (this.destination && this.occupied(this.destination)) {
      this.releaseSeat()
      tip('選んだ席に別のメンバーが座りました。')
    }
    this.invalidate()
  }

  // The DOM nameplates and reactions are independent of the WebGL scene.
  // Speaking changes frequently and must not trigger a new floor render.
  updateStatus(player: Player) {
    this.characters.get(player.id)?.updateStatus(player)
  }

  react(id: string, emoji: string) {
    this.characters.get(id)?.react(emoji)
  }

  private get softwareAuto() {
    return this.software && this.settings.quality === 'auto'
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
    const pixelBudget = this.softwareAuto ? 960 * 540 : 3840 * 2160
    const maxScale = Math.sqrt(pixelBudget / (w * h))
    this.renderer.setDrawingBufferSize(w, h, Math.min(scale[this.settings.quality], maxScale))
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.invalidate()
  }

  relocate(x: number, z: number) {
    this.releaseSeat()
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
    this.orbit.reset(yaw)
    Object.assign(this.settings, { yaw, pitch, distance })
    this.changed()
  }

  private rotate(direction: -1 | 1) {
    this.settings.yaw = this.orbit.turn(direction)
    this.changed()
  }

  private changed() {
    this.hint.hidden = true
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
        if (e.ctrlKey || e.metaKey || e.altKey || editable()) return
        if (e.code === 'Space' && !document.activeElement?.matches('button,a')) {
          e.preventDefault()
          if (!e.repeat) this.toggleSeat()
          return
        }
        if (!controls.has(e.code)) return
        e.preventDefault()
        if (e.code === 'KeyQ' || e.code === 'KeyE') {
          if (!e.repeat) this.rotate(e.code === 'KeyQ' ? -1 : 1)
        } else {
          // Don't lose a short key tap between two animation frames.
          const first = !this.keys.size
          this.keys.add(e.code)
          if (e.code !== 'KeyR' && e.code !== 'KeyF') {
            this.stand()
            this.waypoints = []
          }
          if (first) this.walk(1 / 60)
          this.invalidate()
        }
      },
      { signal },
    )
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), { signal })
    let drag: { x: number; y: number; pointer: number; moved: boolean } | undefined
    const stop = () => {
      this.keys.clear()
      this.waypoints = []
      this.destination = undefined
      this.hint.hidden = true
      this.invalidate()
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
        if (e.button !== 0 || !e.isPrimary || drag) return
        canvas.setPointerCapture(e.pointerId)
        drag = { x: e.clientX, y: e.clientY, pointer: e.pointerId, moved: false }
        this.hint.hidden = true
        canvas.style.cursor = 'grabbing'
      },
      { signal },
    )
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (!drag) {
          if (e.pointerType === 'mouse') this.hover(e.clientX, e.clientY)
          return
        }
        if (drag.pointer === e.pointerId && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) >= 7)
          drag.moved = true
      },
      { signal },
    )
    canvas.addEventListener(
      'pointerleave',
      () => {
        this.hint.hidden = true
      },
      { signal },
    )
    canvas.addEventListener('pointercancel', stop, { signal })
    canvas.addEventListener(
      'pointerup',
      (e) => {
        if (!drag || drag.pointer !== e.pointerId) return
        canvas.style.cursor = 'grab'
        const dx = e.clientX - drag.x,
          dy = e.clientY - drag.y
        // Commit once, on release. A short or vertical drag is neither
        // a turn nor a floor/seat click.
        if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy)) this.rotate(dx < 0 ? 1 : -1)
        else if (!drag.moved && Math.hypot(dx, dy) < 7) this.pick(e.clientX, e.clientY)
        drag = undefined
      },
      { signal },
    )
  }

  private hit(x: number, y: number) {
    const bounds = this.renderer.domElement.getBoundingClientRect()
    const point = new THREE.Vector2(
      ((x - bounds.left) / bounds.width) * 2 - 1,
      1 - ((y - bounds.top) / bounds.height) * 2,
    )
    this.ray.setFromCamera(point, this.camera)
    const people = [...this.characters.values()]
    const chair = this.office.pickSeat(this.ray.ray)
    for (const hit of this.ray.intersectObjects(people.map((c) => c.sprite))) {
      if (chair && chair.distance < hit.distance) break
      const member = people.find((c) => c.sprite === hit.object)!
      // Transparent space at the sides of a billboard can cover an adjacent seat.
      if (hit.uv && member.opaque(hit.uv)) return { member }
    }
    return { seat: chair?.seat }
  }

  private occupied(seat: Seat) {
    for (const c of this.characters.values()) if (!c.mine && c.player.seat === seat.id) return true
    return false
  }

  private hover(x: number, y: number) {
    const { seat, member } = this.hit(x, y)
    const stand = member?.mine && this.self.seat
    this.renderer.domElement.style.cursor = seat || member ? 'pointer' : 'grab'
    this.hint.hidden = !seat && !stand
    if (this.hint.hidden) return
    this.hint.textContent =
      stand || seat?.id === this.self.seat
        ? '立ち上がる'
        : seat && this.occupied(seat)
          ? '使用中'
          : '座る'
    this.hint.style.left = clamp(x, 55, this.host.clientWidth - 55) + 'px'
    this.hint.style.top = Math.max(42, y - 12) + 'px'
  }

  private pick(x: number, y: number) {
    const { seat, member } = this.hit(x, y)
    if (member) {
      if (member.mine && this.self.seat) this.stand()
      else this.onSelect(member.player.id)
    } else if (seat) this.approach(seat)
    else {
      const goal = this.office.floor.pick(this.ray.ray)
      if (goal) this.go(goal)
    }
  }

  private go(goal: Point, seat?: Seat) {
    const path = route(standingPosition(this.self), goal)
    if (!path.length) {
      if (seat) tip('この席までの道が見つかりません。')
      return
    }
    this.stand()
    this.keys.clear()
    this.waypoints = path
    this.destination = seat
    this.invalidate()
  }

  private approach(seat: Seat) {
    if (this.self.seat === seat.id) return this.stand()
    if (this.occupied(seat)) return tip('この席は使用中です。')
    this.go(seat.exit, seat)
  }

  private nearbySeat() {
    let nearest: Seat | undefined
    let radius = 1.25
    for (const seat of seats) {
      const d = Math.hypot(this.self.x - seat.exit.x, this.self.z - seat.exit.z)
      if (d < radius && !this.occupied(seat) && clear(this.self, seat.exit)) {
        radius = d
        nearest = seat
      }
    }
    return nearest
  }

  private toggleSeat() {
    if (this.self.seat || this.destination || this.waiting) return this.stand()
    const seat = this.nearbySeat()
    if (seat) this.approach(seat)
  }

  private seatPrompt() {
    const button = this.seatAction
    const label = this.self.seat
      ? '立ち上がる'
      : this.destination || this.waiting
        ? '移動を中止'
        : !this.waypoints.length && this.nearbySeat()
          ? '座る'
          : ''
    if (button.dataset.label === label) return
    button.dataset.label = label
    button.hidden = !label
    if (label) {
      button.setAttribute('aria-label', label)
      button.innerHTML =
        icon(this.self.seat ? PersonStanding : label === '座る' ? Armchair : X, 18) +
        label +
        '<kbd>Space</kbd>'
    }
  }

  // A movement packet after a request releases the seat even if the room
  // already granted it and the acknowledgement is still in flight.
  releaseSeat() {
    this.hint.hidden = true
    if (this.destination) this.waypoints = []
    this.waiting = this.destination = undefined
    const seat = seatById(this.self.seat)
    if (seat) Object.assign(this.self, seat.exit, { seat: null })
    this.invalidate()
  }

  private stand() {
    const notify = this.waiting || this.self.seat
    this.releaseSeat()
    if (notify) this.send()
  }

  seatResult(request: number, accepted: boolean) {
    if (this.waiting?.request !== request) return
    const { seat } = this.waiting
    this.waiting = undefined
    if (accepted) Object.assign(this.self, seatedPosition(seat))
    else tip('この席は使用中です。')
    this.invalidate()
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
      const dir = Math.atan2(dx, dz) + this.settings.yaw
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
    if (this.destination && !this.waypoints.length) {
      const seat = this.destination
      this.destination = undefined
      if (this.pending) this.send()
      const request = ++this.sequence
      if (this.requestSeat(seat.id, request)) this.waiting = { seat, request }
    }
  }

  private positionCamera(dt: number) {
    const { distance, pitch, yaw } = this.settings
    const { x, z } = this.self
    const ease = 1 - Math.exp(-14 * dt)
    const approach = (from: number, to: number) =>
      Math.abs(to - from) < 0.001 ? to : lerp(from, to, ease)
    const turning = this.orbit.advance(yaw, ease)
    this.pitch = approach(this.pitch, pitch)
    this.distance = approach(this.distance, distance)
    const y = floorHeight(x, z) + 0.75
    this.target.y = approach(this.target.y, y)
    this.target.x = approach(this.target.x, x)
    this.target.z = approach(this.target.z, z)
    const elevation = degToRad(this.pitch)
    const radius = this.distance * Math.cos(elevation)
    this.camera.position.set(
      this.target.x + radius * Math.sin(this.orbit.yaw),
      this.target.y + this.distance * Math.sin(elevation),
      this.target.z + radius * Math.cos(this.orbit.yaw),
    )
    this.camera.lookAt(this.target)
    this.camera.updateMatrixWorld()
    return (
      this.target.x !== x ||
      this.target.y !== y ||
      this.target.z !== z ||
      this.pitch !== pitch ||
      this.distance !== distance ||
      turning
    )
  }

  private labels() {
    const width = this.host.clientWidth,
      height = this.host.clientHeight
    const used: { x: number; y: number; w: number }[] = []
    const projected = new THREE.Vector3()
    const anchors = Array.from(this.characters.values(), (c) => {
      projected.copy(c.group.position)
      projected.y += c.labelHeight
      projected.project(this.camera)
      const { x, y, z } = projected
      const top = Math.round(((1 - y) * height) / 2) - 4
      projected.copy(c.group.position)
      projected.y += c.labelHeight - 0.72 * c.sprite.scale.y
      projected.project(this.camera)
      const size = Math.max(0, ((1 - projected.y) * height) / 2 - top)
      return { c, x: Math.round(((1 + x) * width) / 2), y: top, z, size }
    })
    // A line of seated people viewed along a desk can put the nearest
    // nameplate right across the next person's face. Move it beside the head.
    for (const anchor of anchors) {
      const { c, size, z } = anchor
      let { x, y } = anchor
      const w = Math.min(170, 36 + Array.from(c.player.name).length * 13)
      const blocked = (cx: number, cy: number) =>
        anchors.some(
          (a) =>
            a !== anchor &&
            a.z <= 1 &&
            a.z >= -1 &&
            Math.abs(a.x - cx) < (w + a.size) / 2 &&
            cy > a.y + 6 &&
            cy - 24 < a.y + a.size,
        )
      let side = ''
      if (c.player.seat && blocked(x, y)) {
        const middle = Math.round(y + size * 0.55 + 12)
        const towardEdge = x > width / 2 ? 1 : -1
        for (const sign of [towardEdge, -towardEdge]) {
          const beside = Math.round(x + sign * (size * 0.57 + w / 2 + 9))
          if (beside < w / 2 + 4 || beside > width - w / 2 - 4 || blocked(beside, middle)) continue
          x = beside
          y = middle
          side = sign > 0 ? 'right' : 'left'
          break
        }
      }
      if (c.label.dataset.side !== side) c.label.dataset.side = side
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
        y >= top && z <= 1 && z >= -1 && x >= 0 && x <= width && y >= 24 && y < height + 25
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

  observeFrames(record?: FrameMeter['record']) {
    this.measure = record
    // Count the scene, shadows and all lens passes as one displayed frame.
    this.renderer.info.autoReset = !record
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
      this.destination = undefined
    }
    this.walk(dt)
    this.seatPrompt()
    let moving = this.positionCamera(dt)
    this.renderer.domElement.toggleAttribute('data-camera-settled', !moving)
    for (const c of this.characters.values()) {
      if (c.draw(this.orbit.yaw, degToRad(this.pitch), dt)) moving = true
    }
    this.labels()
    const start = this.measure ? performance.now() : 0
    if (this.measure) this.renderer.info.reset()
    this.office.update(this.renderer, this.camera, this.self, this.distance)
    this.lens.render(this.renderer, this.scene, this.camera, this.softwareAuto)
    if (this.measure) {
      const { calls, triangles } = this.renderer.info.render
      const { width, height } = this.renderer.domElement
      this.measure({ ms: performance.now() - start, calls, triangles, width, height })
    }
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
    this.releaseSeat()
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
    this.seatAction.remove()
    this.hint.remove()
    this.renderer.domElement.remove()
  }
}

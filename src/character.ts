import * as THREE from 'three'
import { drawAvatar, type AvatarPose } from './avatar'
import { angle, quarterTurn } from './camera'
import { floorHeight } from './layout'
import type { createLighting } from './lighting'
import { seatById } from './seats'
import { seatLine, seatedDrop } from './sit'
import { height } from './sprite'
import type { Player } from './types'

const presence = { ok: '話しかけて OK', focus: '集中中', away: '離席' }
const { lerp } = THREE.MathUtils
type Lighting = ReturnType<typeof createLighting>
type Direction = 0 | 1 | 2 | 3
const poseDirection = (orientation: number, yaw: number) =>
  ((Math.round(angle(orientation - yaw) / quarterTurn) + 4) % 4) as Direction

// Clamp a copy of the walkable surface to a small patch under the feet.
// This splits the ring and shadow across treads even at inside corners.
function groundMarker(floor: THREE.BufferGeometry, mine: boolean) {
  const marker = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { mine: { value: mine }, seatHeight: { value: 0 } },
    vertexShader: `
      varying vec2 delta;
      uniform float seatHeight;
      void main(){
        vec3 foot = modelMatrix[3].xyz;
        delta = clamp(position.xz - foot.xz, -.68, .68);
        float y = seatHeight > 0. ? seatHeight + .007 : position.y - foot.y + .018;
        vec3 local = vec3(delta.x,y,delta.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(local,1.);
      }`,
    fragmentShader: `
      varying vec2 delta;
      uniform bool mine;
      uniform float seatHeight;
      void main() {
        float radius = length(delta);
        float shadow = length(delta / (seatHeight>0. ? vec2(.34,.24) : vec2(.39,.245)));
        float aa = min(.04, fwidth(radius)*.5);
        float ring = 1. - smoothstep(.04-aa,.04+aa,abs(radius-.61));
        gl_FragColor = vec4(.059,.018,.04,.34*(1.-smoothstep(.30,1.,shadow)));
        if (mine && seatHeight==0. && ring > 0.) gl_FragColor = vec4(.017,.708,1.,ring);
        #include <colorspace_fragment>
      }`,
  })
  return new THREE.Mesh(floor.clone(), marker)
}

const spriteHeight = 1.7
const unit = spriteHeight / height
const seatedScale = 0.92

export class Character {
  readonly label = document.createElement('button')
  readonly status = document.createElement('span')
  readonly reaction = document.createElement('span')
  readonly group = new THREE.Group()
  readonly sprite = new THREE.Mesh(
    new THREE.PlaneGeometry(1.36, spriteHeight, 1, 38),
    new THREE.MeshBasicMaterial({ alphaTest: 0.5, alphaToCoverage: true }),
  )
  private readonly textures = new Map<Direction, Map<AvatarPose, THREE.CanvasTexture>>()
  private appearance = ''
  private timer?: number
  private gait = 0
  private readonly marker: ReturnType<typeof groundMarker>
  private lastSeat?: string | null
  private landing = 0
  private bend?: number
  private tilt?: number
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
    this.lastSeat = player.seat
    this.marker = groundMarker(floor, mine)
    this.group.add(this.sprite, this.marker)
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

  private clearTextures(visible?: Direction, casting?: Direction) {
    for (const [facing, poses] of this.textures) {
      if (facing === visible || facing === casting) continue
      for (const texture of poses.values()) texture.dispose()
      this.textures.delete(facing)
    }
    if (visible === undefined) this.sprite.material.map = null
  }

  sync(p: Player) {
    this.player = p
    const key = JSON.stringify(p.avatar)
    if (this.appearance !== key) {
      this.clearTextures()
      this.appearance = key
    }
    if (this.label.lastChild!.textContent !== p.name) this.label.lastChild!.textContent = p.name
    this.updateStatus(p)
  }

  updateStatus(p: Player) {
    this.label.classList.toggle('speaking', p.speaking)
    const status = 'status ' + p.presence
    if (this.status.className !== status) this.status.className = status
    const title = p.name + ' · ' + presence[p.presence]
    if (this.label.title !== title) this.label.title = title
  }

  opaque(uv: THREE.Vector2) {
    const canvas = this.sprite.material.map?.image as HTMLCanvasElement | undefined
    if (!canvas) return false
    return (
      canvas.getContext('2d')!.getImageData(uv.x * canvas.width, (1 - uv.y) * canvas.height, 1, 1)
        .data[3] >= 128
    )
  }

  react(emoji: string) {
    clearTimeout(this.timer)
    this.reaction.textContent = emoji
    this.reaction.hidden = false
    this.timer = window.setTimeout(() => {
      this.reaction.hidden = true
    }, 2700)
  }

  // Only the lower legs extend past the cushion. Keep the hips anchored
  // even when the boots are lifted for a steep camera pitch.
  private drape(direction: Direction, pitch: number, relative?: number) {
    if (relative === this.bend && (relative === undefined || this.tilt === pitch)) return
    this.bend = relative
    this.tilt = pitch
    const { position, uv } = this.sprite.geometry.attributes
    const dx = relative === undefined ? 0 : Math.sin(relative)
    const dz = relative === undefined ? 0 : Math.cos(relative)
    const side = direction === 1 || direction === 3
    const shift = side ? dx * 0.43 - Math.sign(dx) * 0.368 : dx * 0.13
    const reach = side ? dz * 0.42 : Math.sign(dz) * 0.455
    // Keep the boots in front of the cushion, but limit the projected
    // length of the thigh at steep camera pitches.
    const rise =
      Math.max(0, reach * Math.sin(pitch) - 0.103) / (Math.cos(pitch) * this.sprite.scale.y)
    for (let i = 0; i < position.count; i++) {
      const row = Math.round((1 - uv.getY(i)) * height)
      const fold = THREE.MathUtils.smoothstep(row, seatLine, seatLine + 40)
      // Front-facing shins must clear the cushion before descending.
      // At 30 pixels below the hip the fold reaches 38 cm, beyond even
      // the sofa edge. Return to the original boot height over the next 30.
      const clearance = !side && reach > 0 ? Math.max(0, 30 - Math.abs(row - seatLine - 30)) : 0
      position.setXYZ(
        i,
        (uv.getX(i) - 0.5) * 1.36 + fold * shift,
        (height / 2 - row + clearance) * unit + fold * rise,
        fold * reach,
      )
    }
    position.needsUpdate = true
    this.sprite.geometry.computeBoundingSphere()
  }

  get labelHeight() {
    return (
      this.sprite.position.y +
      (0.85 - (this.player.seat ? seatedDrop * unit : 0)) * this.sprite.scale.y
    )
  }

  draw(yaw: number, pitch: number, dt: number) {
    const p = this.player
    const pos = this.group.position
    const seat = seatById(p.seat)
    if (p.seat !== this.lastSeat) {
      this.landing = seat ? 1 : 0
      this.lastSeat = p.seat
    }
    this.landing = Math.max(0, this.landing - dt / 0.24)
    const d = Math.hypot(p.x - pos.x, p.z - pos.z)
    const moving = d > 0.001 && d < 2
    const t = seat || this.mine || !moving ? 1 : 1 - Math.exp(-19 * dt)
    pos.x = lerp(pos.x, p.x, t)
    pos.z = lerp(pos.z, p.z, t)
    pos.y = floorHeight(pos.x, pos.z)
    // Keep the sprite upright in world space. Compensate foreshortening
    // around the point of support, so the hips stay on the seat even at 60°.
    const scale = seat ? seatedScale : 1
    const anchor = seat ? seat.height + 0.004 + 0.1 * this.landing ** 2 : 0
    const offset = seat ? (seatLine - height / 2) * unit : 0.84
    this.sprite.rotation.y = yaw
    this.sprite.scale.set(scale, scale * Math.min(1.55, 1 / Math.cos(pitch)), 1)
    this.sprite.position.y = anchor + offset * this.sprite.scale.y
    this.marker.material.uniforms.seatHeight.value = seat?.height ?? 0
    const { slope, avatarTint } = this.lighting
    const direction = poseDirection(p.dir, yaw)
    this.drape(direction, pitch, seat ? angle(p.dir - yaw) : undefined)
    const casting = poseDirection(p.dir, Math.atan2(slope.x, slope.y))
    this.gait = moving && !seat ? this.gait + d * t : 0
    const frame = seat
      ? seat.kind === 'chair' || seat.kind === 'stool'
        ? 'desk'
        : 'sit'
      : Math.floor(this.gait / 0.32) % 4
    // Share pose textures when the camera and light see the same side.
    this.clearTextures(direction, casting)
    this.sprite.material.color.copy(avatarTint)
    this.sprite.material.map = this.pose(direction, frame)
    this.shadow.update(pos, this.pose(casting, frame), anchor + offset * scale, scale)
    return moving || this.landing > 0
  }

  private pose(direction: Direction, frame: AvatarPose) {
    let poses = this.textures.get(direction)
    if (!poses) {
      poses = new Map()
      this.textures.set(direction, poses)
    }
    let texture = poses.get(frame)
    if (!texture) {
      texture = new THREE.CanvasTexture(drawAvatar(this.player.avatar, direction, frame))
      texture.colorSpace = THREE.SRGBColorSpace
      texture.minFilter = THREE.LinearMipmapLinearFilter
      texture.magFilter = THREE.NearestFilter
      texture.generateMipmaps = true
      poses.set(frame, texture)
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

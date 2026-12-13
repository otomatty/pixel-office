import { Ray, Scene, Vector3 } from 'three'
import { loadAvatars } from '../src/avatar'
import { Character } from '../src/character'
import { buildOffice } from '../src/environment'
import { floorHeight } from '../src/layout'
import { seatedPosition, seats } from '../src/seats'
import { seatLine } from '../src/sit'
import { height } from '../src/sprite'
import { defaultAvatar, defaultSettings, type Player } from '../src/types'

export function checkSeatSurfaces() {
  const office = buildOffice(new Scene())
  const ray = new Ray()
  const pitch = (defaultSettings.pitch * Math.PI) / 180
  const radius = Math.cos(pitch)
  const misaligned: string[] = []
  const obscured: string[] = []
  for (const seat of seats) {
    const cushion = new Vector3(seat.x, floorHeight(seat.x, seat.z) + seat.height, seat.z)
    ray.origin.copy(cushion)
    ray.origin.y += 3
    ray.direction.set(0, -1, 0)
    const hit = office.pickSeat(ray)
    if (hit?.seat.id !== seat.id || Math.abs(hit.distance - 3) > 0.02) misaligned.push(seat.id)

    // The desk may block one or more views. At least one of the four
    // headings should reach the cushion or backrest at the default pitch.
    const visible = [0, 1, 2, 3].some((turn) => {
      const yaw = (turn * Math.PI) / 2
      ray.direction.set(-radius * Math.sin(yaw), -Math.sin(pitch), -radius * Math.cos(yaw))
      return [0, 0.18, 0.34].some((offset) => {
        ray.origin.copy(cushion).addScaledVector(ray.direction, -11)
        ray.origin.y += offset
        return office.pickSeat(ray)?.seat.id === seat.id
      })
    })
    if (!visible) obscured.push(seat.id)
  }
  office.dispose()
  return { misaligned, obscured }
}

// Inspect the actual sprite vertices in world units, independently of the
// camera projection. Foreshortening must never displace the hips.
export async function measureSeatAnchor() {
  await loadAvatars()
  const office = buildOffice(new Scene())
  let maxHeightError = 0
  let maxDepthError = 0
  let minBootReach = Infinity
  let minClearance = Infinity
  for (const seat of [seats[0], seats[seats.length - 1]]) {
    const player: Player = {
      ...seatedPosition(seat),
      id: 'seated',
      name: 'テスト',
      avatar: defaultAvatar,
      presence: 'ok',
      audio: false,
      video: false,
      share: false,
      speaking: false,
    }
    const actor = new Character(
      player,
      true,
      office.floor.mesh.geometry,
      office.lighting,
      document.createElement('div'),
      () => {},
    )
    const { sprite } = actor
    const { position, uv } = sprite.geometry.attributes
    const hip = Array.from({ length: uv.count }, (_, i) => i).find(
      (i) => Math.round((1 - uv.getY(i)) * height) === seatLine,
    )
    if (hip === undefined) throw new Error('Missing vertices at the seat line')
    for (const pitch of [15, 60]) {
      for (let turn = 0; turn < 4; turn++) {
        actor.draw(seat.dir + (turn * Math.PI) / 2, (pitch * Math.PI) / 180, 1)
        const hipHeight = sprite.position.y + position.getY(hip) * sprite.scale.y
        maxHeightError = Math.max(maxHeightError, Math.abs(hipHeight - seat.height))
        maxDepthError = Math.max(maxDepthError, Math.abs(position.getZ(hip)))
        if (turn !== 0) continue
        minBootReach = Math.min(minBootReach, position.getZ(position.count - 1))
        // Reject a leg that goes through the cushion and reappears as a detached boot.
        for (let i = hip; i < position.count && position.getZ(i) < 0.375; i++) {
          const y = sprite.position.y + position.getY(i) * sprite.scale.y
          minClearance = Math.min(minClearance, y - seat.height)
        }
      }
    }
    actor.destroy()
  }
  office.dispose()
  return { maxHeightError, maxDepthError, minBootReach, minClearance }
}

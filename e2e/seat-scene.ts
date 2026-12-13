import { Ray, Scene, Vector3 } from 'three'
import { buildOffice } from '../src/environment'
import { floorHeight } from '../src/layout'
import { seats } from '../src/seats'
import { defaultSettings } from '../src/types'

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

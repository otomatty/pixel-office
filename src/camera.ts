export const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
export const quarterTurn = Math.PI / 2

// Older profiles can contain any orbit angle. Normalize to the same four
// headings for rendering, keyboard movement, positional sound and storage.
export function cameraYaw(yaw: number) {
  const turns = Math.round((yaw % (2 * Math.PI)) / quarterTurn)
  return [0, quarterTurn, Math.PI, -quarterTurn][(turns + 4) % 4]
}

// Keep the animation target unwrapped until the turn finishes. Otherwise
// three quick right turns look like a single left turn across the ±π seam.
export class CameraOrbit {
  yaw: number
  private target: number

  constructor(heading: number) {
    this.yaw = this.target = cameraYaw(heading)
  }

  turn(direction: -1 | 1) {
    this.target += direction * quarterTurn
    return cameraYaw(this.target)
  }

  reset(heading: number) {
    this.target = this.yaw + angle(heading - this.yaw)
  }

  advance(heading: number, ease: number) {
    // Profile rollback can change the stored heading without a key press.
    if (cameraYaw(this.target) !== heading) this.reset(heading)
    const delta = this.target - this.yaw
    if (Math.abs(delta) < 0.001) {
      this.yaw = this.target = heading
      return false
    }
    this.yaw += Math.sign(delta) * Math.min(quarterTurn, Math.abs(delta) * ease)
    return true
  }
}

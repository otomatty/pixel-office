import type { Settings } from './types'

// Keep the editor and camera on the latest local values. Write immutable
// snapshots in submission order. Acknowledgements never rewrite the view.
export class SettingsQueue {
  private pending = Promise.resolve()
  private confirmed: Settings
  private latest?: Settings

  constructor(
    private current: Settings,
    private write: (snapshot: Settings) => Promise<unknown>,
    private changed: (previous: Settings) => void,
  ) {
    this.confirmed = { ...current }
  }

  private apply(next: Settings) {
    const previous = { ...this.current }
    Object.assign(this.current, next)
    this.changed(previous)
  }

  // A submitted save may still finish after leaving. Never roll a new
  // session's camera or device selection back on an old failure.
  leave() {
    this.latest = undefined
  }

  save(draft: Settings) {
    const snapshot = { ...draft }
    this.latest = snapshot
    if (draft !== this.current) this.apply(snapshot)
    const write = this.pending.then(async () => {
      try {
        await this.write(snapshot)
        this.confirmed = snapshot
      } catch (error) {
        if (this.latest === snapshot) {
          const restored = { ...this.current }
          for (const key of Object.keys(snapshot) as (keyof Settings)[]) {
            if (restored[key] === snapshot[key])
              Object.assign(restored, { [key]: this.confirmed[key] })
          }
          this.apply(restored)
        }
        throw error
      }
    })
    this.pending = write.catch(() => {})
    return write
  }
}

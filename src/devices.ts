import { deviceError, slots, unavailable, type Device } from './readiness'

export type DeviceEvents = {
  requestShare: (request: number, active: boolean) => boolean
  error: (text: string) => void
}

function release(stream?: MediaStream) {
  for (const track of stream?.getTracks() ?? []) {
    track.onended = null
    track.stop()
  }
}

// Each permission prompt belongs to one request. A later switch, stop or
// disconnect invalidates it even when the browser cannot cancel the picker.
export class LocalDevices {
  readonly live: Partial<Record<Device, MediaStream>> = {}
  private pending: Partial<Record<Device, symbol>> = {}
  private stopped = false
  private shareRequest = 0
  private shareTimer = 0
  private granted = false

  constructor(
    private options: DeviceEvents,
    private resume: () => void,
    private changed: (kind: Device) => void,
  ) {}

  get sharing() {
    return !!this.live.share && this.granted
  }

  async toggle(kind: Device, deviceId?: string) {
    if (this.live[kind] || this.pending[kind]) this.set(kind)
    else await this.open(kind, deviceId)
  }

  stopAll() {
    for (const kind of slots) if (this.live[kind] || this.pending[kind]) this.set(kind)
  }

  async switchDevice(kind: 'mic' | 'camera', deviceId: string) {
    if (!this.live[kind] && !this.pending[kind]) return
    // Retire the deselected source before waiting for permission. A disconnect
    // can invalidate the picker, and only live tracks are restored on rejoin.
    if (this.live[kind]) this.set(kind)
    await this.open(kind, deviceId)
  }

  private async open(kind: Device, deviceId?: string) {
    if (this.stopped) return
    this.resume()
    const key = (this.pending[kind] = Symbol())
    try {
      const devices = navigator.mediaDevices
      const reason = unavailable(kind)
      if (reason) return this.options.error(reason)
      // Never substitute an unselected camera or microphone without consent.
      const id = deviceId ? { exact: deviceId } : undefined
      const stream =
        kind === 'share'
          ? await devices.getDisplayMedia({
              video: { width: { max: 1600 }, height: { max: 900 }, frameRate: { max: 10 } },
              audio: false,
            })
          : await devices.getUserMedia(
              kind === 'mic'
                ? {
                    audio: {
                      deviceId: id,
                      echoCancellation: true,
                      noiseSuppression: true,
                      channelCount: 1,
                    },
                  }
                : {
                    video: {
                      deviceId: id,
                      width: { ideal: 320, max: 480 },
                      height: { ideal: 180, max: 270 },
                      frameRate: { max: 15 },
                    },
                  },
            )
      if (this.pending[kind] !== key || this.stopped) {
        release(stream)
        return
      }
      if (!stream.getTracks().some((track) => track.readyState === 'live')) {
        release(stream)
        throw new DOMException('Capture ended', 'NotReadableError')
      }
      this.set(kind, stream)
    } catch (error) {
      if (this.pending[kind] === key) {
        if (this.live[kind]) this.set(kind)
        this.options.error(deviceError(kind, error))
      }
    } finally {
      if (this.pending[kind] === key) delete this.pending[kind]
    }
  }

  shareResult(request: number, accepted: boolean) {
    if (request !== this.shareRequest || !this.live.share || this.granted) return
    clearTimeout(this.shareTimer)
    if (!accepted) {
      this.set('share')
      this.options.error('別のメンバーが画面を共有しています。')
      return
    }
    this.granted = true
    this.changed('share')
  }

  private set(kind: Device, stream?: MediaStream) {
    delete this.pending[kind]
    release(this.live[kind])
    this.live[kind] = stream
    if (kind === 'share') {
      clearTimeout(this.shareTimer)
      this.granted = false
      const request = ++this.shareRequest
      if (!this.options.requestShare(request, !!stream) && stream) {
        this.set('share')
        this.options.error('接続後にもう一度画面共有を開始してください。')
        return
      }
      if (stream)
        this.shareTimer = window.setTimeout(() => {
          if (request !== this.shareRequest || this.granted) return
          this.set('share')
          this.options.error('共有の開始を確認できなかったため、画面共有を停止しました。')
        }, 10000)
    }
    if (stream)
      for (const track of stream.getTracks())
        track.onended = () => {
          if (this.live[kind] === stream) this.set(kind)
        }
    this.changed(kind)
  }

  leave() {
    // A reconnect may place us near different people. Never resume screen
    // capture or honor a stale picker result after losing the office.
    this.pending = {}
    if (this.live.share) this.set('share')
  }

  dispose() {
    this.stopped = true
    clearTimeout(this.shareTimer)
    this.pending = {}
    for (const kind of slots) {
      release(this.live[kind])
      delete this.live[kind]
    }
  }
}

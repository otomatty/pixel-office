import { distance, spatialAudio, wantsVideo } from './proximity'
import { planUploads, type ConnectionHint } from './media-policy'
import type { Player } from './types'

import { LocalDevices, type DeviceEvents } from './devices'
import { PeerLink, type Signaling } from './peer'
import { TurnClient, type RequestTurn } from './turn'
import type { Device } from './readiness'

type Videos = { camera?: MediaStream; share?: MediaStream }
type Options = Signaling & DeviceEvents & { change: () => void; requestTurn?: RequestTurn }

function liveVideo(stream?: MediaStream) {
  const track = stream?.getVideoTracks()[0]
  return track?.readyState === 'live' && !track.muted ? stream : undefined
}

export class OfficeMedia {
  private uploads: ReturnType<typeof planUploads>['audience'] = new Map()
  get audience() {
    return this.uploads
  }
  readonly streams = new Map<string, Videos>()
  readonly speaking = new Set<string>()
  private devices: LocalDevices
  private peers = new Map<string, PeerLink>()
  private context?: AudioContext
  private analyser?: AnalyserNode
  private input?: MediaStreamAudioSourceNode
  private samples = new Float32Array(512)
  private self?: Player
  private others: Player[] = []
  private yaw = 0
  private lastVoice = 0
  private voiceTimer = 0
  private peerTimer = 0
  private idleTimer = 0
  private idling = false
  private tones = 0
  private stopped = false
  private reportedAt = 0
  private retryAfter = 0
  private activeIce?: RTCIceServer[]
  readonly turn?: TurnClient

  constructor(private options: Options) {
    this.devices = new LocalDevices(options, () => this.resume(), this.deviceChanged)
    if (options.requestTurn) {
      this.turn = new TurnClient(
        options.requestTurn,
        (servers) => {
          const ice = [...(options.iceServers ?? []), ...servers]
          this.activeIce = servers.length ? ice : undefined
          for (const peer of this.peers.values()) peer.updateIce(ice, !!servers.length)
        },
        () => options.error('通話の中継設定を取得できません。直接接続を試しながら再取得します。'),
      )
    }
  }

  private checkVoice = () => {
    if (!this.self || !this.mic) return
    if (this.level > 0.09) this.lastVoice = Date.now()
    const active = this.self.presence === 'ok' && Date.now() - this.lastVoice < 400
    if (active !== this.speaking.has(this.self.id)) {
      if (active) this.speaking.add(this.self.id)
      else this.speaking.delete(this.self.id)
      this.options.change()
    }
  }

  private updateActivity() {
    const voice = !this.stopped && !!this.self && this.mic
    if (voice !== !!this.voiceTimer) {
      clearInterval(this.voiceTimer)
      this.voiceTimer = voice ? window.setInterval(this.checkVoice, 100) : 0
    }
    const retry = !!this.self && (this.peers.size > 0 || Date.now() < this.retryAfter)
    if (retry !== !!this.peerTimer) {
      clearInterval(this.peerTimer)
      this.peerTimer = retry ? window.setInterval(this.refresh, 1000) : 0
    }
    const context = this.context
    if (!context || this.stopped) return
    // Keep the context unlocked by the user's gesture, but stop processing
    // silence. A remote track must wake it even if the tab is hidden.
    const needed = this.mic || this.tones > 0 || [...this.peers.values()].some((p) => p.volume > 0)
    if (needed) {
      clearTimeout(this.idleTimer)
      this.idleTimer = 0
      if (this.idling) {
        this.idling = false
        void context.resume().catch(() => {})
      }
    } else if (!this.idleTimer && !this.idling) {
      // Avoid repeatedly suspending when crossing the edge of a conversation.
      this.idleTimer = window.setTimeout(() => {
        this.idleTimer = 0
        if (context.state !== 'running') return
        this.idling = true
        void context.suspend().catch(() => {
          this.idling = false
        })
      }, 1500)
    }
  }

  get mic() {
    return !!this.devices.live.mic
  }
  get camera() {
    return !!this.devices.live.camera
  }
  get share() {
    return !!this.devices.live.share
  }
  get sharing() {
    return this.devices.sharing
  }
  get preview() {
    return this.devices.live.camera
  }
  get screen() {
    return this.devices.live.share
  }
  get level() {
    if (!this.analyser) return 0
    this.analyser.getFloatTimeDomainData(this.samples)
    let sum = 0
    for (const n of this.samples) sum += n * n
    return Math.min(1, 6 * Math.sqrt(sum / this.samples.length))
  }

  // Invoke in a click/key handler to satisfy WebKit's autoplay policy.
  resume() {
    if (this.stopped || !window.AudioContext) return
    this.context ??= new AudioContext({ latencyHint: 'interactive' })
    if (!this.idling && this.context.state !== 'running') void this.context.resume().catch(() => {})
    this.refresh()
  }

  testSpeaker() {
    this.resume()
    const context = this.context
    if (!context) return this.options.error('この環境では音を再生できません。')
    const tone = context.createOscillator()
    const volume = context.createGain()
    const now = context.currentTime
    tone.frequency.setValueAtTime(523.25, now)
    tone.frequency.setValueAtTime(659.25, now + 0.2)
    volume.gain.setValueAtTime(0, now)
    volume.gain.linearRampToValueAtTime(0.06, now + 0.03)
    volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.65)
    tone.connect(volume).connect(context.destination)
    this.tones++
    this.updateActivity()
    tone.onended = () => {
      this.tones--
      this.updateActivity()
    }
    tone.start(now)
    tone.stop(now + 0.7)
  }

  toggle(kind: Device, deviceId?: string) {
    return this.devices.toggle(kind, deviceId)
  }

  stopDevices() {
    this.devices.stopAll()
  }

  switchDevice(kind: 'mic' | 'camera', deviceId: string) {
    return this.devices.switchDevice(kind, deviceId)
  }

  shareResult(request: number, accepted: boolean) {
    this.devices.shareResult(request, accepted)
  }

  private deviceChanged = (kind: Device) => {
    const stream = this.devices.live[kind]
    if (kind === 'mic') {
      this.lastVoice = 0
      if (this.self) this.speaking.delete(this.self.id)
      this.input?.disconnect()
      this.input = this.analyser = undefined
      if (stream && this.context) {
        this.input = this.context.createMediaStreamSource(stream)
        this.analyser = this.context.createAnalyser()
        this.analyser.fftSize = this.samples.length
        this.input.connect(this.analyser)
      }
    }
    this.refresh()
    this.options.change()
  }

  update(self: Player, others: Player[], yaw: number) {
    this.self = self
    this.others = others
    this.yaw = yaw
    this.refresh()
  }

  receive(from: string, data: unknown) {
    const peer = this.peers.get(from)
    if (!peer || !data || typeof data !== 'object') return
    const message = data as Record<string, unknown>
    if (!peer.offerer && peer.session && message.session !== peer.session && message.description) {
      peer.close()
      this.refresh()
    }
    this.peers.get(from)?.receive(message)
  }

  private refresh = () => {
    if (this.stopped) return
    if (!this.self) return this.updateActivity()
    const self = { ...this.self, audio: this.mic, video: this.camera, share: this.sharing }
    const { connection } = navigator as Navigator & { connection?: ConnectionHint }
    const { people, audience, limits } = planUploads(self, this.others, connection)
    this.uploads = audience
    let changed = false
    const stale = new Set(this.peers.keys())
    if (self.presence === 'ok')
      for (const other of this.others) {
        const id = other.id
        if (id === self.id || other.presence !== 'ok') continue
        let peer = this.peers.get(id)
        const d = distance(self, other)
        if (d >= (peer ? 8.5 : 8)) continue
        if (!(self.audio || self.video || self.share || other.audio || other.video || other.share))
          continue
        const inside = d < 8
        const outgoing = audience.get(id)
        const receiveCamera = wantsVideo(self, people, other, 'video')
        const receiveScreen = wantsVideo(self, people, other, 'share')
        // Do not allocate idle ICE/TURN connections between two cameras
        // when neither has a subscription. Preserve existing links in the
        // half-metre outer band but remove every track immediately.
        if (inside && !(outgoing || other.audio || receiveCamera || receiveScreen)) continue
        if (
          peer &&
          (peer.pc.signalingState === 'closed' ||
            (peer.failedAt && Date.now() - peer.failedAt > 3000) ||
            (!peer.failedAt &&
              peer.pc.connectionState !== 'connected' &&
              Date.now() - peer.born > 12000))
        ) {
          if (Date.now() - this.reportedAt > 60000 && peer.pc.signalingState !== 'closed') {
            this.reportedAt = Date.now()
            this.options.error(
              '通話の再接続中です。接続できない場合はネットワークや TURN 設定を確認してください。',
            )
          }
          peer.close()
          peer = undefined
        }
        if (!peer) {
          this.peers.delete(id)
          if (Date.now() < this.retryAfter) continue
          try {
            peer = new PeerLink(id, self.id < id, this.options, this.refresh, this.turn?.ensure())
            if (this.activeIce) peer.updateIce(this.activeIce, false)
          } catch {
            // An unsupported browser or invalid ICE settings must not break
            // roster updates and chat for the entire floor.
            this.options.error('通話を開始できません。ブラウザと ICE 設定を確認してください。')
            this.retryAfter = Date.now() + 30000
            continue
          }
          this.peers.set(id, peer)
        }
        stale.delete(id)
        const { gain, pan } = spatialAudio(other.x - self.x, other.z - self.z, this.yaw)
        peer.mix(this.context, other.audio ? gain : 0, pan)
        peer.sync(
          [
            (outgoing?.audio && this.devices.live.mic?.getAudioTracks()[0]) || null,
            (outgoing?.video && this.devices.live.camera?.getVideoTracks()[0]) || null,
            (outgoing?.share && this.devices.live.share?.getVideoTracks()[0]) || null,
          ],
          limits,
        )
        const camera = receiveCamera ? liveVideo(peer.received.camera) : undefined
        const share = receiveScreen ? liveVideo(peer.received.share) : undefined
        const previous = this.streams.get(id)
        if (camera !== previous?.camera || share !== previous?.share) {
          if (camera || share) this.streams.set(id, { camera, share })
          else this.streams.delete(id)
          changed = true
        }
      }
    for (const id of stale) {
      this.peers.get(id)?.close()
      this.peers.delete(id)
      if (this.streams.delete(id)) changed = true
    }
    if (this.peers.size) void this.turn?.ensure()
    this.updateActivity()
    if (changed) this.options.change()
  }

  // Read existing connections on demand. Opening diagnostics must never
  // create a connection, start media, or change the subscription plan.
  statsSources(): Pick<RTCPeerConnection, 'getStats' | 'connectionState'>[] {
    return Array.from(this.peers.values(), (peer) => peer.pc)
  }

  leave() {
    this.self = undefined
    this.others = []
    for (const peer of this.peers.values()) peer.close()
    this.peers.clear()
    this.turn?.reset()
    this.uploads.clear()
    this.streams.clear()
    this.speaking.clear()
    this.devices.leave()
    this.updateActivity()
  }

  dispose() {
    if (this.stopped) return
    this.stopped = true
    this.devices.dispose()
    this.leave()
    clearTimeout(this.idleTimer)
    this.input?.disconnect()
    if (this.context && this.context.state !== 'closed') void this.context.close()
  }
}

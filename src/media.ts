import { distance, spatialAudio, wantsVideo } from './proximity'
import { planUploads, type ConnectionHint } from './media-policy'
import type { Player } from './types'

import { deviceError, unavailable, type Device } from './readiness'
type Videos = { camera?: MediaStream; share?: MediaStream }
type Options = {
  send: (to: string, data: unknown) => void
  requestShare: (request: number, active: boolean) => boolean
  change: () => void
  error: (text: string) => void
  iceServers?: RTCIceServer[]
}

const slots: Device[] = ['mic', 'camera', 'share']
function liveVideo(stream?: MediaStream) {
  const track = stream?.getVideoTracks()[0]
  return track?.readyState === 'live' && !track.muted ? stream : undefined
}

type Limits = ReturnType<typeof planUploads>['limits']
type EncodingState = { applied?: Limits[number]; pending: boolean; retryAt: number }

/**
 * One connection per active pair. The lower ID always offers; the three
 * transceivers are permanent so toggles don't require a new negotiation.
 */
class Link {
  pc: RTCPeerConnection
  session = ''
  born = Date.now()
  failedAt = 0
  candidates: RTCIceCandidateInit[] = []
  receiveQueue = Promise.resolve()
  private encoding: EncodingState[] = slots.map(() => ({ pending: false, retryAt: 0 }))
  sent = new Map<RTCRtpSender, MediaStreamTrack | null>()
  received: Partial<Record<Device, MediaStream>> = {}
  gain?: GainNode
  pan?: StereoPannerNode
  source?: MediaStreamAudioSourceNode
  audio?: HTMLAudioElement
  volume = 0
  panning = 0

  constructor(
    readonly id: string,
    readonly offerer: boolean,
    private options: Options,
    private refresh: () => void,
  ) {
    const pc = (this.pc = new RTCPeerConnection({ iceServers: options.iceServers ?? [] }))
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') this.failedAt = 0
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected')
        this.failedAt ||= Date.now()
    }
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) this.send({ candidate: candidate.toJSON() })
    }
    if (offerer) {
      this.session = crypto.randomUUID()
      for (const slot of slots)
        pc.addTransceiver(slot === 'mic' ? 'audio' : 'video', { direction: 'sendrecv' })
      this.receiveQueue = this.describe().catch(() => {
        this.failedAt = Date.now()
      })
    }
  }

  private send(payload: Record<string, unknown>) {
    if (this.pc.signalingState !== 'closed')
      this.options.send(this.id, { session: this.session, ...payload })
  }

  private async addCandidate(candidate: RTCIceCandidateInit) {
    try {
      await this.pc.addIceCandidate(candidate)
    } catch {
      // Other candidates can still connect. Let connection state decide retries.
    }
  }

  private async describe() {
    await this.pc.setLocalDescription()
    this.send({ description: this.pc.localDescription?.toJSON() })
  }

  // Trickle ICE and SDP arrive on the same ordered socket, but asynchronous
  // description processing still needs serialization and a candidate queue.
  receive(message: Record<string, unknown>) {
    this.receiveQueue = this.receiveQueue
      .then(async () => {
        const pc = this.pc
        if (pc.signalingState === 'closed') return
        if (typeof message.session !== 'string' || !message.session) return
        if (!this.session) this.session = message.session
        if (message.session !== this.session) return
        if (message.candidate) {
          const candidate = message.candidate as RTCIceCandidateInit
          if (pc.remoteDescription) await this.addCandidate(candidate)
          else if (this.candidates.length < 64) this.candidates.push(candidate)
          return
        }
        const description = message.description as RTCSessionDescriptionInit | undefined
        if (
          !description ||
          description.type !== (this.offerer ? 'answer' : 'offer') ||
          pc.remoteDescription
        )
          return
        await pc.setRemoteDescription(description)
        const channels = pc.getTransceivers()
        if (channels.length !== 3) throw Error('Unexpected track count')
        if (!this.offerer) {
          for (const channel of channels) channel.direction = 'sendrecv'
          await this.describe()
        }
        for (const candidate of this.candidates) await this.addCandidate(candidate)
        this.candidates.length = 0
        channels.forEach(({ receiver }, i) => {
          const { track } = receiver
          this.received[slots[i]] = new MediaStream([track])
          track.onended = track.onunmute = track.onmute = this.refresh
        })
        this.refresh()
      })
      .catch(() => {
        this.failedAt ||= Date.now()
      })
  }

  private async applyLimit(sender: RTCRtpSender, state: EncodingState, limit: Limits[number]) {
    state.pending = true
    try {
      const params = sender.getParameters()
      if (!params.encodings?.length) return
      Object.assign(params.encodings[0], limit)
      await sender.setParameters(params)
      state.applied = limit
    } catch {
      // A transient rejection must not leave the previous budget in place
      // forever. Avoid retrying unsupported parameters on every movement.
      state.retryAt = Date.now() + 1000
    } finally {
      state.pending = false
    }
  }

  sync(tracks: (MediaStreamTrack | null)[], limits: Limits) {
    if (!this.pc.remoteDescription || this.pc.signalingState !== 'stable') return
    this.pc.getTransceivers().forEach(({ sender }, i) => {
      const next = tracks[i]
      // A change of tier needs no new tracks or SDP negotiation. Never
      // delay a detach while waiting for an optional encoding adjustment.
      const state = this.encoding[i]
      if (next && !state.pending && state.applied !== limits[i] && Date.now() >= state.retryAt)
        void this.applyLimit(sender, state, limits[i])
      if ((this.sent.get(sender) ?? null) === next) return
      this.sent.set(sender, next)
      void sender.replaceTrack(next).catch(() => {
        // A failed detach must never continue sending outside the room.
        this.close()
      })
    })
  }

  mix(ctx: AudioContext | undefined, volume: number, pan: number) {
    if (!ctx || !this.received.mic) return
    if (!this.source) {
      if (!volume) return
      // Chromium can stop pulling remote samples without a playing consumer.
      this.audio = new Audio()
      this.audio.muted = true
      this.audio.srcObject = this.received.mic
      void this.audio.play().catch(() => {})
      this.source = ctx.createMediaStreamSource(this.received.mic)
      this.gain = ctx.createGain()
      this.gain.gain.value = 0
      this.pan = ctx.createStereoPanner()
      this.source.connect(this.gain).connect(this.pan).connect(ctx.destination)
    }
    if (volume !== this.volume) {
      this.volume = volume
      if (volume === 0) this.gain!.gain.setValueAtTime(0, ctx.currentTime)
      else this.gain!.gain.setTargetAtTime(volume, ctx.currentTime, 0.035)
    }
    if (pan !== this.panning) {
      this.panning = pan
      this.pan!.pan.setTargetAtTime(pan, ctx.currentTime, 0.035)
    }
  }

  close() {
    this.pc.close()
    this.source?.disconnect()
    this.gain?.disconnect()
    this.pan?.disconnect()
    if (this.audio) this.audio.srcObject = null
  }
}

export class OfficeMedia {
  private uploads: ReturnType<typeof planUploads>['audience'] = new Map()
  get audience() {
    return this.uploads
  }
  readonly streams = new Map<string, Videos>()
  readonly speaking = new Set<string>()
  private live: Partial<Record<Device, MediaStream>> = {}
  private pending: Partial<Record<Device, symbol>> = {}
  private peers = new Map<string, Link>()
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
  private shareRequest = 0
  private shareTimer = 0
  private granted = false
  private reportedAt = 0
  private retryAfter = 0

  constructor(private options: Options) {}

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
    return !!this.live.mic
  }
  get camera() {
    return !!this.live.camera
  }
  get share() {
    return !!this.live.share
  }
  get sharing() {
    return this.share && this.granted
  }
  get preview() {
    return this.live.camera
  }
  get screen() {
    return this.live.share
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

  async toggle(kind: Device, deviceId?: string) {
    if (this.live[kind] || this.pending[kind]) this.set(kind)
    else await this.open(kind, deviceId)
  }

  stopDevices() {
    for (const kind of slots) if (this.live[kind] || this.pending[kind]) this.set(kind)
  }

  async switchDevice(kind: 'mic' | 'camera', deviceId: string) {
    if (this.live[kind] || this.pending[kind]) await this.open(kind, deviceId)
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
        for (const track of stream.getTracks()) track.stop()
        return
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
    if (request !== this.shareRequest || !this.share || this.granted) return
    clearTimeout(this.shareTimer)
    if (!accepted) {
      this.set('share')
      this.options.error('別のメンバーが画面を共有しています。')
      return
    }
    this.granted = true
    this.refresh()
    this.options.change()
  }

  private set(kind: Device, stream?: MediaStream) {
    delete this.pending[kind]
    this.live[kind]?.getTracks().forEach((track) => track.stop())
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
      stream.getTracks()[0].onended = () => {
        if (this.live[kind] === stream) this.set(kind)
      }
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
            peer = new Link(id, self.id < id, this.options, this.refresh)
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
            (outgoing?.audio && this.live.mic?.getAudioTracks()[0]) || null,
            (outgoing?.video && this.live.camera?.getVideoTracks()[0]) || null,
            (outgoing?.share && this.live.share?.getVideoTracks()[0]) || null,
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
    this.updateActivity()
    if (changed) this.options.change()
  }

  leave() {
    this.self = undefined
    this.others = []
    for (const peer of this.peers.values()) peer.close()
    this.peers.clear()
    this.uploads.clear()
    this.streams.clear()
    this.speaking.clear()
    // A reconnect may place us near different people. Never resume screen
    // capture or honor a stale picker result after losing the office.
    if (this.share) this.set('share')
    this.pending = {}
    this.updateActivity()
  }

  dispose() {
    if (this.stopped) return
    this.stopped = true
    clearTimeout(this.shareTimer)
    this.live.share?.getTracks().forEach((track) => track.stop())
    delete this.live.share
    this.leave()
    clearTimeout(this.idleTimer)
    for (const stream of Object.values(this.live))
      stream?.getTracks().forEach((track) => track.stop())
    this.live = {}
    this.input?.disconnect()
    if (this.context && this.context.state !== 'closed') void this.context.close()
  }
}

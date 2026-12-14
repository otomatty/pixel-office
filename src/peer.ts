import type { planUploads } from './media-policy'
import { slots, type Device } from './readiness'

export type Signaling = {
  send: (to: string, data: unknown) => void
  iceServers?: RTCIceServer[]
}

type Limits = ReturnType<typeof planUploads>['limits']
type EncodingState = { applied?: Limits[number]; pending: boolean; retryAt: number }

/**
 * One connection per active pair. The lower ID always offers; the three
 * transceivers are permanent so toggles don't require a new negotiation.
 */
export class PeerLink {
  readonly pc: RTCPeerConnection
  session = ''
  born = Date.now()
  failedAt = 0
  private candidates: RTCIceCandidateInit[] = []
  private receiveQueue = Promise.resolve()
  private encoding: EncodingState[] = slots.map(() => ({ pending: false, retryAt: 0 }))
  private sent = new Map<RTCRtpSender, MediaStreamTrack | null>()
  readonly received: Partial<Record<Device, MediaStream>> = {}
  private gain?: GainNode
  private pan?: StereoPannerNode
  private source?: MediaStreamAudioSourceNode
  private audio?: HTMLAudioElement
  volume = 0
  private panning = 0

  constructor(
    readonly id: string,
    readonly offerer: boolean,
    private options: Signaling,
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
        if (channels.length !== slots.length) throw Error('Unexpected track count')
        if (!this.offerer) {
          for (const channel of channels) channel.direction = 'sendrecv'
          await this.describe()
        }
        for (const candidate of this.candidates) await this.addCandidate(candidate)
        this.candidates.length = 0
        if (this.pc.signalingState === 'closed') return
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
    this.pc.onconnectionstatechange = this.pc.onicecandidate = null
    for (const stream of Object.values(this.received)) {
      for (const track of stream.getTracks()) track.onended = track.onmute = track.onunmute = null
    }
    this.pc.close()
    this.source?.disconnect()
    this.gain?.disconnect()
    this.pan?.disconnect()
    if (this.audio) this.audio.srcObject = null
  }
}

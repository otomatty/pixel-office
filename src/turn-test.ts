// A user-initiated loopback test. Only a fixed data-channel message can leave
// the tab. Both endpoints require TURN, so a direct path cannot pass the test.
export async function testRelay(iceServers: RTCIceServer[], signal: AbortSignal) {
  const peers: RTCPeerConnection[] = []
  function endpoint() {
    const peer = new RTCPeerConnection({ iceServers, iceTransportPolicy: 'relay' })
    peers.push(peer)
    return peer
  }
  try {
    signal.throwIfAborted()
    const a = endpoint()
    const b = endpoint()
    await new Promise<void>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      const candidates = (source: RTCPeerConnection, destination: RTCPeerConnection) => {
        const pending: RTCIceCandidate[] = []
        const add = (candidate: RTCIceCandidate) => {
          void destination.addIceCandidate(candidate).catch(() => {
            // Other candidates may still work.
          })
        }
        source.onicecandidate = ({ candidate }) => {
          if (candidate?.type !== 'relay') return
          if (destination.remoteDescription) add(candidate)
          else pending.push(candidate)
        }
        source.onconnectionstatechange = () => {
          if (source.connectionState === 'failed') reject(Error('TURN connection failed'))
        }
        return () => pending.splice(0).forEach(add)
      }
      const toB = candidates(a, b)
      const toA = candidates(b, a)
      b.ondatachannel = ({ channel }) => {
        channel.onmessage = ({ data }) => {
          if (data === 'ping') channel.send('pong')
        }
      }
      const channel = a.createDataChannel('turn-test')
      channel.onopen = () => channel.send('ping')
      channel.onmessage = ({ data }) => {
        if (data === 'pong') resolve()
      }
      async function connect() {
        await a.setLocalDescription()
        await b.setRemoteDescription(a.localDescription!)
        toB()
        await b.setLocalDescription()
        await a.setRemoteDescription(b.localDescription!)
        toA()
      }
      void connect().catch(reject)
    })
  } finally {
    for (const peer of peers) peer.close()
  }
}

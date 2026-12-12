interface ImportMeta {
  readonly env: { readonly DEV: boolean }
}

// Public STUN/TURN configuration has the same wire shape in the Worker and the browser.
interface RTCIceServer {
  urls: string | string[]
  username?: string
  credential?: string
}

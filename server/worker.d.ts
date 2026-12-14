declare const __OFFICE_REVISION__: string

interface ImportMeta {
  readonly env: { readonly DEV: boolean; readonly MODE: string }
}

// Public STUN/TURN configuration has the same wire shape in the Worker and the browser.
interface RTCIceServer {
  urls: string | string[]
  username?: string
  credential?: string
}

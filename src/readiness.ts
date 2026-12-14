export const slots = ['mic', 'camera', 'share'] as const
export type Device = (typeof slots)[number]
export const devices = { mic: 'マイク', camera: 'カメラ', share: '画面共有' }

export function deviceError(kind: Device, error: unknown) {
  const label = devices[kind]
  const name = error instanceof Error ? error.name : ''
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return kind === 'share'
        ? '画面共有を開始しませんでした。共有する画面を選んでください。'
        : label + 'の使用が許可されていません。ブラウザのサイト設定と端末の権限を確認してください。'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return kind === 'share'
        ? '共有できる画面が見つかりません。'
        : label + 'が見つかりません。接続を確認するか、機器を「システム既定」に切り替えてください。'
    case 'NotReadableError':
      return label + 'を使用できません。他のアプリで使用中でないか確認してください。'
    default:
      return label + 'を開始できません。機器とブラウザの許可を確認してください。'
  }
}

// Check capabilities, not browser names. Do not prompt for any permissions.
export function unavailable(kind: Device) {
  if (!window.isSecureContext) return 'HTTPS で開くと通話できます。'
  if (!window.RTCPeerConnection || (kind === 'mic' && !window.AudioContext))
    return 'このブラウザでは' + devices[kind] + 'を使用できません。'
  if (
    kind === 'share'
      ? !navigator.mediaDevices?.getDisplayMedia
      : !navigator.mediaDevices?.getUserMedia
  )
    return 'この環境では' + devices[kind] + 'を使用できません。'
  return ''
}

export function supportsFloor() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return false
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return true
  } catch {
    return false
  }
}

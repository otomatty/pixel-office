export type Avatar = {
  base: number
  body: number
  hair: number
  face: number
  top: number
  bottom: number
}
export type Presence = 'ok' | 'focus' | 'away'
export type Position = { x: number; z: number; dir: number } // dir in radians, 0 = toward +z, clockwise toward +x
export type Settings = {
  yaw: number
  pitch: number
  distance: number
  quality: 'auto' | 'low' | 'mid' | 'high'
  mic: string
  camera: string
}
export type Player = Position & {
  seat?: string | null
  id: string
  name: string
  avatar: Avatar
  presence: Presence
  audio: boolean
  video: boolean
  share: boolean
  speaking: boolean
}
export type Profile = Player & { email: string; admin: boolean; settings: Settings; first: boolean }
export type TurnLease = { iceServers: RTCIceServer[]; expiresIn: number }
export type Session = {
  user: Profile | null
  demo: boolean
  loginReady: boolean
  iceServers?: RTCIceServer[]
  iceInvalid?: boolean
  turnEnabled?: boolean
}
export type Member = {
  id: string
  name: string
  email: string
  admin: boolean
  invited: boolean
  link?: string
}
export type Chat = { id: string; from: string; name: string; body: string; time: number }
export type Changes = Partial<Omit<Player, 'id' | 'name'>>
export type ClientEvent =
  | { type: 'share'; request: number; active: boolean }
  | { type: 'sit'; seat: string; request: number }
  | { type: 'reaction'; emoji: string }
  | { type: 'update'; patch: Changes }
  | { type: 'signal'; to: string; data: unknown }
  | { type: 'chat'; id?: string; body: string }
  | { type: 'knock'; to: string }
  | { type: 'ping' }
export type ServerEvent =
  | { type: 'share'; request: number; accepted: boolean }
  | { type: 'sit'; request: number; accepted: boolean }
  | { type: 'disconnect'; code: number }
  | { type: 'reaction'; from: string; emoji: string }
  | { type: 'init'; players: Player[]; messages: Chat[] }
  | { type: 'join'; player: Player }
  | { type: 'leave'; id: string }
  | { type: 'update'; id: string; patch: Changes }
  | { type: 'signal'; from: string; data: unknown }
  | { type: 'chat'; message: Chat }
  | { type: 'knock'; from: string }
  | { type: 'knockSent'; to: string }
  | { type: 'error'; message: string; chatId?: string }
  | { type: 'pong' }
export const defaultAvatar: Avatar = { base: 0, body: 0, hair: 0, face: 0, top: 0, bottom: 0 }
export const defaultSettings: Settings = {
  yaw: 0,
  pitch: 15,
  distance: 27,
  quality: 'auto',
  mic: '',
  camera: '',
}

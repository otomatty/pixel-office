import { cameraYaw } from '../src/camera'
import { standingPosition } from '../src/seats'
import { canWalk, entrance, spawn } from '../src/layout'
import { defaultAvatar, defaultSettings } from '../src/types'
import type { Chat, Member, Player, Profile } from '../src/types'

export const day = 86_400_000
export const sessionLifetime = 14 * day
const historyLifetime = 30 * day

type Account = {
  id: string
  email: string
  name: string
  admin: number
  sub: string | null
  prefs: string
}
type Login = { sub: string; email: string; name: string }

function member(row: Account): Member {
  return { id: row.id, email: row.email, name: row.name, admin: !!row.admin, invited: !row.sub }
}

function profile(row: Account): Profile {
  const prefs = JSON.parse(row.prefs)
  if (!canWalk(prefs.x, prefs.z)) Object.assign(prefs, spawn)
  if (prefs.settings) prefs.settings.yaw = cameraYaw(prefs.settings.yaw)
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    admin: !!row.admin,
    first: true,
    avatar: defaultAvatar,
    settings: defaultSettings,
    presence: 'ok',
    dir: 0,
    ...prefs,
    audio: false,
    video: false,
    share: false,
    speaking: false,
  }
}

export function publicPlayer(user: Profile): Player {
  const { id, name, avatar, x, z, dir, presence, audio, video, share, speaking } = user
  return {
    id,
    name,
    avatar,
    x,
    z,
    dir,
    seat: user.seat ?? null,
    presence,
    audio,
    video,
    share,
    speaking,
  }
}

export class Store {
  constructor(private sql: SqlStorage) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
        admin INTEGER NOT NULL DEFAULT 0, sub TEXT UNIQUE, prefs TEXT NOT NULL DEFAULT '{}'
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chat (
        id TEXT PRIMARY KEY, author TEXT REFERENCES accounts(id) ON DELETE SET NULL,
        body TEXT NOT NULL, time INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chat_time ON chat(time);
    `)
  }

  private account(id: string) {
    return this.sql.exec<Account>('SELECT * FROM accounts WHERE id=?', id).toArray()[0]
  }

  private create(email: string, name: string, admin: boolean, sub: string | null) {
    return this.sql
      .exec<Account>(
        'INSERT INTO accounts(id,email,name,admin,sub) VALUES(?,?,?,?,?) RETURNING *',
        crypto.randomUUID(),
        email,
        name,
        Number(admin),
        sub,
      )
      .one()
  }

  private accept(id: string, sub: string, name: string) {
    return this.sql
      .exec<Account>(
        'UPDATE accounts SET sub=?, name=? WHERE id=? AND sub IS NULL RETURNING *',
        sub,
        name,
        id,
      )
      .one()
  }

  google({ sub, name, email }: Login, adminEmail: string) {
    const user = this.sql.exec<Account>('SELECT * FROM accounts WHERE email=?', email).toArray()[0]
    if (user?.sub) return user.sub === sub ? profile(user) : undefined
    if (this.sql.exec('SELECT id FROM accounts WHERE sub=?', sub).toArray().length) return
    if (!user && (email !== adminEmail.trim().toLowerCase() || this.hasAdmin())) return
    const created = profile(
      user ? this.accept(user.id, sub, name) : this.create(email, name, true, sub),
    )
    // New Google members enter through the south door. Demo sessions showcase the central aisle.
    Object.assign(created, entrance)
    this.save(created)
    return created
  }

  private hasAdmin() {
    return this.sql.exec('SELECT id FROM accounts WHERE admin=1 LIMIT 1').toArray().length > 0
  }

  demo(remembered: string, invite?: string | null) {
    if (invite && invite !== '1') {
      const user = this.account(invite)
      if (!user || user.sub) return
      return profile(this.accept(invite, 'demo:' + invite, user.email.split('@')[0].slice(0, 24)))
    }
    const existing = this.account(remembered)
    if (existing?.sub) return profile(existing)
    const id = crypto.randomUUID()
    const names = new Set(this.members().map((m) => m.name))
    const name =
      ['ハル', 'ナツ', 'アキ', 'ユウ', 'ソラ', 'カエデ', 'ヒナ', 'ツキ', 'ミナト', 'アサヒ'].find(
        (value) => !names.has(value),
      ) ?? 'メンバー' + id.slice(0, 3)
    const user = profile(this.create(id + '@demo.invalid', name, true, 'demo:' + id))
    user.first = false
    this.save(user)
    return user
  }

  login(id: string, lifetime = sessionLifetime) {
    const token = crypto.randomUUID()
    this.sql.exec('INSERT INTO sessions VALUES(?,?,?)', token, id, Date.now() + lifetime)
    return token
  }

  logout(token: string) {
    return this.sql
      .exec<{ account: string }>('DELETE FROM sessions WHERE token=? RETURNING account', token)
      .toArray()[0]?.account
  }

  session(token: string) {
    const row = this.sql
      .exec<Account & { expires: number }>(
        'SELECT a.*,s.expires FROM accounts a JOIN sessions s ON a.id=s.account WHERE s.token=? AND s.expires>?',
        token,
        Date.now(),
      )
      .toArray()[0]
    if (row) return { user: profile(row), expires: row.expires }
  }

  save(user: Profile) {
    const { name, avatar, settings, dir, presence, first, id } = user
    const { x, z } = standingPosition(user)
    const prefs = JSON.stringify({ avatar, settings, x, z, dir, presence, first })
    this.sql.exec('UPDATE accounts SET name=?,prefs=? WHERE id=?', name, prefs, id)
  }

  checkpoint(player: Player) {
    const { id, dir, presence, avatar } = player
    const { x, z } = standingPosition(player)
    this.sql.exec(
      'UPDATE accounts SET prefs=json_patch(prefs,?) WHERE id=?',
      JSON.stringify({ x, z, dir, presence, avatar }),
      id,
    )
  }

  members() {
    return this.sql
      .exec<Account>('SELECT * FROM accounts ORDER BY admin DESC, rowid')
      .toArray()
      .map(member)
  }

  invite(email: string) {
    if (this.sql.exec('SELECT id FROM accounts WHERE email=?', email).toArray().length) return
    return member(this.create(email, email.split('@')[0], false, null))
  }

  remove(id: string) {
    return (
      this.sql.exec('DELETE FROM accounts WHERE id=? AND admin=0 RETURNING id', id).toArray()
        .length > 0
    )
  }

  chat(message: Chat) {
    // A retry can arrive after the first commit but before the browser saw its echo.
    const inserted = this.sql
      .exec(
        'INSERT INTO chat VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING id',
        message.id,
        message.from,
        message.body,
        message.time,
      )
      .toArray()
    if (inserted.length) return { message, created: true }
    const saved = this.sql
      .exec<{ time: number }>(
        'SELECT time FROM chat WHERE id=? AND author=? AND body=? AND time>?',
        message.id,
        message.from,
        message.body,
        Date.now() - historyLifetime,
      )
      .toArray()[0]
    if (saved) return { message: { ...message, time: saved.time }, created: false }
  }

  history(): Chat[] {
    return this.sql
      .exec<Chat>(
        `
      SELECT c.id, coalesce(a.id, '') as "from", coalesce(a.name, '削除済みメンバー') as name, c.body, c.time
      FROM chat c LEFT JOIN accounts a ON c.author=a.id
      WHERE c.time>? ORDER BY c.time DESC, c.rowid DESC LIMIT 100
    `,
        Date.now() - historyLifetime,
      )
      .toArray()
      .reverse()
  }

  cleanup(demo = false) {
    this.sql.exec('DELETE FROM sessions WHERE expires<=?', Date.now())
    this.sql.exec('DELETE FROM chat WHERE time<=?', Date.now() - historyLifetime)
    if (demo)
      this.sql.exec(
        'DELETE FROM accounts WHERE sub IS NOT NULL AND id NOT IN (SELECT account FROM sessions)',
      )
  }
}

import { expect, test } from 'bun:test'
import { loginConfigured, parseIce } from '../server/config'

test('初回管理者と OAuth の設定不足を検出する', () => {
  const env = {
    GOOGLE_CLIENT_ID: 'client',
    GOOGLE_CLIENT_SECRET: 'secret',
    ADMIN_EMAIL: 'admin@example.org',
  }
  expect(loginConfigured(env)).toBe(true)
  expect(loginConfigured({ ...env, ADMIN_EMAIL: 'invalid' })).toBe(false)
  expect(loginConfigured({ ...env, GOOGLE_CLIENT_SECRET: '  ' })).toBe(false)
  expect(loginConfigured({})).toBe(false)
})

test('通話サーバーの設定を検証し、余分な値はブラウザへ返さない', () => {
  const stun = { urls: 'stun:example.org:3478', privateKey: 'not-a-client-field' }
  const turn = {
    urls: ['turn:example.org?transport=udp', 'turns:example.org:443?transport=tcp'],
    username: 'test',
    credential: 'temporary',
  }
  expect(parseIce(JSON.stringify([stun, turn]))).toEqual([{ urls: [stun.urls] }, turn])
  expect(parseIce()).toEqual([])
  for (const value of [
    'not-json',
    '{}',
    '[null]',
    '[{"urls":[]}]',
    '[{"urls":"turn:example.org"}]',
    '[{"urls":"https://example.org"}]',
  ]) {
    expect(parseIce(value)).toBeUndefined()
  }
})

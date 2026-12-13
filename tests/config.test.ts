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

test('ICE URL のホストとポートを検証し、角括弧付き IPv6 と省略可能なポートを受け付ける', () => {
  const urls = [
    'stun:example.org',
    'stun:192.0.2.1:1',
    'stun:[::1]',
    'stuns:[2001:db8::1]:65535',
    'turn:[2001:db8::2]:3478?transport=udp',
    'turns:relay.example.org:5349?transport=tcp',
  ]
  const server = { urls, username: 'test', credential: 'temporary' }
  expect(parseIce(JSON.stringify([server]))).toEqual([server])
  for (const invalid of [
    'stun:example.org:abc',
    'stun:example.org:',
    'turn:example.org:0',
    'turn:example.org:65536?transport=tcp',
    'stun:example.org:3478:80',
    'stun::3478',
    'stun:bad..host',
    'stun:-invalid.org',
    'stun:192.0.2.256',
    'stun:example.org?transport=udp',
    'stun:2001:db8::1',
    'stun:[2001:::1]:3478',
    'turns:[2001:db8::1]:abc?transport=tcp',
  ]) {
    expect(parseIce(JSON.stringify([{ ...server, urls: [urls[0], invalid] }]))).toBeUndefined()
  }
})

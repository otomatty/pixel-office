import { expect, test } from 'bun:test'
import { loginConfigured, parseIce, validEmail } from '../server/config'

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

test('メールアドレスは254文字まで受け付け、認証設定の空白を検出する', () => {
  const longest = 'a'.repeat(242) + '@example.org'
  expect(validEmail(longest)).toBe(true)
  for (const email of ['a' + longest, ' a@example.org', 'a@example.org ', 'x@@example.org']) {
    expect(validEmail(email)).toBe(false)
  }
  const oauth = { GOOGLE_CLIENT_ID: 'client', ADMIN_EMAIL: '  a@example.org  ' }
  expect(loginConfigured(oauth)).toBe(false)
  expect(loginConfigured({ ...oauth, GOOGLE_CLIENT_SECRET: 'secret' })).toBe(true)
  expect(loginConfigured({ ...oauth, GOOGLE_CLIENT_ID: ' ', GOOGLE_CLIENT_SECRET: 'secret' })).toBe(
    false,
  )
})

test('TURN の認証情報が片方でも欠落したり型が違ったりすると設定全体を拒否する', () => {
  const valid = { urls: 'turn:example.org', username: 'test', credential: 'temporary' }
  for (const key of ['username', 'credential']) {
    for (const invalid of [undefined, '', null, 1, []]) {
      expect(parseIce(JSON.stringify([valid, { ...valid, [key]: invalid }]))).toBeUndefined()
    }
  }
  expect(parseIce('""')).toBeUndefined()
})

test('ICE URL はホスト全体と各ラベルの長さを検証し、末尾のドットは許可する', () => {
  const label = 'a'.repeat(63)
  const host = [label, label, label, 'b'.repeat(61)].join('.')
  const urls = ['stun:' + host, 'stun:example.org.']
  expect(parseIce(JSON.stringify([{ urls }]))).toEqual([{ urls }])
  for (const invalid of [
    'stun:' + host + 'b',
    'stun:' + label + 'a.org',
    'stun:abc-.org',
    'xxxstun:example.org',
    ['stun:example.org'],
    123,
  ]) {
    expect(parseIce(JSON.stringify([{ urls: [invalid] }]))).toBeUndefined()
  }
})

test('STUN と TURN の大文字小文字を区別せず、STUN ホスト名に turn が含まれても認証情報を転送しない', () => {
  const urls = ['STUN:turn:3478', 'StUnS:turns:443']
  const auth = { username: 'name', credential: 'temporary' }
  expect(parseIce(JSON.stringify([{ urls, ...auth }]))).toEqual([{ urls }])
  const relay = { urls: ['TURNS:example.org?transport=tcp'], ...auth }
  expect(parseIce(JSON.stringify([relay]))).toEqual([relay])
  expect(parseIce(JSON.stringify([{ urls: relay.urls }]))).toBeUndefined()
})

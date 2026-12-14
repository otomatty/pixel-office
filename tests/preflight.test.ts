import { test, expect } from 'bun:test'
import { preflight } from '../scripts/preflight'

const valid = {
  GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'mock-value-never-print',
  ADMIN_EMAIL: 'owner@example.org',
  ICE_SERVERS: '[]',
}
test('本番設定の検証は機密値を返さず、TURN 未設定でも直接通話を許可する', () => {
  const result = preflight(valid)
  expect(result.errors).toHaveLength(0)
  expect(result.warnings.join()).toContain('TURN')
  for (const fields of [
    { GOOGLE_CLIENT_ID: 12 },
    { GOOGLE_CLIENT_SECRET: '  ' },
    { ADMIN_EMAIL: 'invalid' },
    { ICE_SERVERS: 'not-json' },
    { ICE_SERVERS: JSON.stringify([{ urls: 'stun:example.org:abc' }]) },
    { ICE_SERVERS: [{}] },
    { LOCAL_DEMO: 'enabled' },
    { VITE_TOKEN: 'mock-value-never-print' },
  ]) {
    const invalid = preflight({ ...valid, ...fields })
    expect(invalid.errors.length).toBeGreaterThan(0)
    expect(JSON.stringify(invalid)).not.toContain('mock-value-never-print')
  }
})

test('設定ファイルのパース失敗時も端末やログに内容を残さない', async () => {
  const proc = Bun.spawn(
    [process.execPath, 'scripts/preflight.ts', '/dev/stdin', 'https://office.example.org'],
    {
      stdin: new TextEncoder().encode('{"GOOGLE_CLIENT_SECRET":"mock-value-never-print",'),
      stdout: 'pipe',
      stderr: 'pipe',
    },
  )
  const output = (await new Response(proc.stdout).text()) + (await new Response(proc.stderr).text())
  expect(await proc.exited).toBe(1)
  expect(output).toContain('JSON')
  expect(output).not.toContain('mock-value-never-print')
})

test('Cloudflare TURN はキーの組を検証し、静的な設定値やキーを出力しない', () => {
  const turn = { TURN_KEY_ID: 'a'.repeat(32), TURN_KEY_API_TOKEN: 'f'.repeat(64) }
  expect(preflight({ ...valid, ...turn }, true)).toEqual({ errors: [], warnings: [] })
  expect(preflight(valid, true).errors.length).toBeGreaterThan(0)
  for (const fields of [
    { TURN_KEY_ID: turn.TURN_KEY_ID },
    { TURN_KEY_API_TOKEN: turn.TURN_KEY_API_TOKEN },
    { ...turn, TURN_KEY_API_TOKEN: ' ' },
    { ...turn, TURN_KEY_ID: '../key' },
    { ...turn, TURN_KEY_API_TOKEN: 'bad\nheader' },
    {
      ...turn,
      ICE_SERVERS: JSON.stringify([
        {
          urls: 'turn:turn.cloudflare.com:3478',
          username: 'name',
          credential: turn.TURN_KEY_API_TOKEN,
        },
      ]),
    },
  ]) {
    const result = preflight({ ...valid, ...fields })
    expect(result.errors.length).toBeGreaterThan(0)
    expect(JSON.stringify(result)).not.toContain(turn.TURN_KEY_API_TOKEN)
  }
})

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

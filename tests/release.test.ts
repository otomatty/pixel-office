import { expect, test } from 'bun:test'
import { officeSecrets, turnSecrets } from '../scripts/preflight'
import { checkBuild, releaseOrigin, releasePlan } from '../scripts/release'
import { entryScript, verifyOffice } from '../scripts/verify'

const staging = 'https://test.example.org'
const production = 'https://office.example.org'

test('両環境の公開ジョブで必要な Secrets だけを明示的に受け渡す', async () => {
  const workflow = async (name: string) =>
    Bun.YAML.parse(await Bun.file(`${import.meta.dir}/../.github/workflows/${name}.yml`).text())
  const ci = (await workflow('ci')) as { jobs: Record<string, { secrets: unknown }> }
  const deploy = (await workflow('deploy')) as {
    on: { workflow_call: { secrets: unknown } }
  }
  const names = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', ...officeSecrets]
  for (const target of ['staging', 'production']) {
    const keys = target === 'staging' ? [...names, ...turnSecrets] : names
    const mapping = Object.fromEntries(keys.map((name) => [name, '${{ secrets.' + name + ' }}']))
    expect(ci.jobs[target].secrets).toEqual(mapping)
  }
  expect(deploy.on.workflow_call.secrets).toEqual({
    ...Object.fromEntries(names.map((name) => [name, { required: true }])),
    TURN_KEY_ID: { required: false },
    TURN_KEY_API_TOKEN: { required: false },
  })
})

test('公開先は正規化した別々の HTTPS オリジンだけを受け付ける', () => {
  expect(releaseOrigin('production', staging, production + '/')).toBe(production)
  expect(releaseOrigin('staging', staging, production)).toBe(staging)
  for (const value of [
    '',
    'http://test.example.org',
    'https://office.EXAMPLE.org:443/',
    'https://a:b@test.example.org',
    staging + '/path',
    staging + '?key=1',
    staging + '#frag',
  ])
    expect(() => releaseOrigin('staging', value, production)).toThrow()
})

test('ステージングと本番の取り違え、プレビューと公開用の設定不備を拒否する', () => {
  const secret = { type: 'secret' }
  const worker = {
    name: 'pixel-office-staging',
    env: {
      GOOGLE_CLIENT_ID: secret,
      GOOGLE_CLIENT_SECRET: secret,
      ADMIN_EMAIL: secret,
      ICE_SERVERS: secret,
      TURN_KEY_ID: secret,
      TURN_KEY_API_TOKEN: secret,
    },
  }
  const build = { mode: 'staging', isPreview: false }
  expect(() => checkBuild('staging', build, worker)).not.toThrow()
  expect(() => checkBuild('production', build, worker)).toThrow()
  expect(() => checkBuild('staging', { ...build, mode: 'production' }, worker)).toThrow()
  expect(() => checkBuild('staging', { ...build, isPreview: true }, worker)).toThrow()
  expect(() => checkBuild('staging', build, { ...worker, name: 'pixel-office' })).toThrow()
  for (const env of [
    {},
    { ...worker.env, LOCAL_DEMO: { type: 'text' } },
    { ...worker.env, ADMIN_EMAIL: { type: 'text' } },
    { ...worker.env, TURN_KEY_API_TOKEN: { type: 'text' } },
  ]) {
    expect(() => checkBuild('staging', build, { ...worker, env })).toThrow()
  }
})

const entry = '/assets/index-a28f.js'
const revision = 'a'.repeat(40)
const headers = {
  'X-Office-Revision': revision,
  'X-Office-Environment': 'staging',
  'Cache-Control': 'no-store',
}
const session = { user: null, demo: false, loginReady: true }
const redirect = (provider: string, callback: string) =>
  new Response(null, {
    status: 302,
    headers: {
      location: provider + '/o/oauth2/v2/auth?redirect_uri=' + encodeURIComponent(callback),
    },
  })
const provider = 'https://accounts.google.com'

function verify(replace?: Record<string, Response>) {
  const pages: Record<string, Response> = {
    '/api/session': Response.json(session, { headers }),
    '/': new Response('<script src="' + entry + '"></script>'),
    [entry]: new Response('export {}', { headers: { 'Content-Type': 'text/javascript' } }),
    '/api/login': redirect(provider, staging + '/api/callback'),
    ...replace,
  }
  const calls: string[] = []
  return verifyOffice(staging, 'staging', revision, entry, async (url) => {
    const { origin, pathname } = new URL(url)
    expect(origin).toBe(staging)
    calls.push(pathname)
    return pages[pathname]
  }).then(() => calls)
}

test('公開直後は匿名で Worker と配布物を確認し、Google へのリダイレクトを追わない', async () => {
  expect(await verify()).toEqual(['/api/session', '/', entry, '/api/login'])
  expect(() => entryScript('<script src="https://other.example.org/app.js"></script>')).toThrow()
})

test('別の環境や古い版、デモ有効、認証設定漏れや転送先違いを成功扱いしない', async () => {
  const changedHeaders: Record<string, string>[] = [
    { 'X-Office-Revision': 'older' },
    { 'X-Office-Environment': 'production' },
    { 'Cache-Control': 'public' },
    { 'Set-Cookie': 'test=1' },
  ]
  for (const response of [
    ...changedHeaders.map((values) =>
      Response.json(session, { headers: { ...headers, ...values } }),
    ),
    ...[
      { demo: true },
      { user: {} },
      { loginReady: false },
      { iceServers: [] },
      { turnEnabled: true },
    ].map((values) => Response.json({ ...session, ...values }, { headers })),
  ])
    await expect(verify({ '/api/session': response })).rejects.toThrow()
  await expect(
    verify({ '/': new Response('<script src="/assets/old.js"></script>') }),
  ).rejects.toThrow()
  await expect(verify({ [entry]: new Response('not found', { status: 404 }) })).rejects.toThrow()
  await expect(
    verify({ '/api/login': redirect(provider, production + '/api/callback') }),
  ).rejects.toThrow()
  await expect(
    verify({ '/api/login': redirect('https://example.org', staging + '/api/callback') }),
  ).rejects.toThrow()
})

test('公開操作を main に限定し、TURN キーをステージングにだけ渡す', () => {
  const env = {
    GITHUB_ACTIONS: 'true',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_SHA: revision,
    CLOUDFLARE_API_TOKEN: 'test-token',
    CLOUDFLARE_ACCOUNT_ID: 'test-account',
    STAGING_ORIGIN: staging,
    PRODUCTION_ORIGIN: production,
    GOOGLE_CLIENT_ID: 'fake.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'example-secret',
    ADMIN_EMAIL: 'owner@example.org',
    ICE_SERVERS: '[]',
  }
  const publish = (changes: Record<string, string>) =>
    releasePlan('production', '--publish', { ...env, ...changes })
  expect(publish({}).origin).toBe(production)
  expect(publish({ GITHUB_EVENT_NAME: 'workflow_dispatch' }).publish).toBe(true)
  expect(Object.keys(publish({}).secrets).sort()).toEqual([
    'ADMIN_EMAIL',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'ICE_SERVERS',
  ])
  for (const key of Object.keys(env)) expect(() => publish({ [key]: '' })).toThrow()
  expect(() => publish({ GITHUB_EVENT_NAME: 'pull_request' })).toThrow()
  expect(() => publish({ GITHUB_REF: 'refs/heads/topic' })).toThrow()
  expect(() => publish({ ICE_SERVERS: 'bad-config' })).toThrow()
  expect(() => releasePlan('preview', '--publish', env)).toThrow()
  expect(() => releasePlan('production', '--unknown', env)).toThrow()
  const dry = releasePlan('staging', '--dry-run', env)
  expect(dry.publish).toBe(false)
  expect(dry.origin).toBe('')
  expect(JSON.stringify(dry)).not.toContain('example-secret')
  expect(JSON.stringify(dry)).not.toContain('test-token')
  const turn = { TURN_KEY_ID: '1'.repeat(32), TURN_KEY_API_TOKEN: 'a'.repeat(64) }
  expect(() => releasePlan('staging', '--publish', env)).toThrow()
  expect(() =>
    releasePlan('staging', '--publish', { ...env, TURN_KEY_ID: turn.TURN_KEY_ID }),
  ).toThrow()
  const stage = releasePlan('staging', '--publish', { ...env, ...turn })
  expect(stage.secrets).toMatchObject(turn)
  expect(stage.secrets).not.toHaveProperty('CLOUDFLARE_API_TOKEN')
  expect(publish(turn).secrets).toEqual(publish({}).secrets)
  expect(JSON.stringify(releasePlan('staging', '--dry-run', turn))).not.toContain(
    turn.TURN_KEY_API_TOKEN,
  )
})

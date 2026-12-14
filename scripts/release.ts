import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { allWorkerSecrets, httpsOrigin, preflight, workerSecrets } from './preflight'
import { entryScript, verifyOffice } from './verify'

class ReleaseError extends Error {}

type Target = 'staging' | 'production'
const workers = { staging: 'pixel-office-staging', production: 'pixel-office' }
const fixture = {
  GOOGLE_CLIENT_ID: 'dry-run.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'dry-run-only',
  ADMIN_EMAIL: 'owner@example.org',
  ICE_SERVERS: '[]',
}

export function releaseOrigin(target: Target, staging: string, production: string) {
  const origins = { staging: httpsOrigin(staging), production: httpsOrigin(production) }
  if (origins.staging === origins.production) throw new ReleaseError('The two origins must differ')
  return origins[target]
}

export function checkBuild(
  target: Target,
  build: { mode: string; isPreview: boolean },
  worker: { name: string; env: Record<string, { type: string }> },
) {
  if (build.mode !== target || build.isPreview !== false || worker.name !== workers[target])
    throw new ReleaseError('Wrong deployment target')
  const required = workerSecrets(target)
  if (
    Object.keys(worker.env).length !== required.length ||
    required.some((key) => worker.env[key]?.type !== 'secret')
  )
    throw new ReleaseError('Unexpected Worker bindings')
}

export function releasePlan(
  target: string,
  action: string,
  env: Record<string, string | undefined>,
) {
  if (
    (target !== 'staging' && target !== 'production') ||
    (action !== '--publish' && action !== '--dry-run')
  )
    throw new ReleaseError('Invalid arguments')
  const publish = action === '--publish'
  const revision = env.GITHUB_SHA || 'local'
  let origin = ''
  if (publish) {
    if (
      env.GITHUB_ACTIONS !== 'true' ||
      env.GITHUB_REF !== 'refs/heads/main' ||
      !['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME ?? '') ||
      !/^[a-f0-9]{40}$/.test(revision) ||
      !env.CLOUDFLARE_API_TOKEN?.trim() ||
      !env.CLOUDFLARE_ACCOUNT_ID?.trim()
    )
      throw new ReleaseError('Missing release context')
    origin = releaseOrigin(target, env.STAGING_ORIGIN ?? '', env.PRODUCTION_ORIGIN ?? '')
  }

  const source: Record<string, string | undefined> = publish
    ? env
    : {
        ...fixture,
        TURN_KEY_ID: '0'.repeat(32),
        TURN_KEY_API_TOKEN: '0'.repeat(64),
      }
  const secrets = Object.fromEntries(workerSecrets(target).map((key) => [key, source[key]]))
  const { errors, warnings } = preflight(secrets, target === 'staging')
  if (errors.length) throw new ReleaseError(errors.join(' '))
  return { target, origin, revision, secrets, warnings, publish } as const
}

async function release() {
  const [, , name, action] = Bun.argv
  const { target, origin, revision, secrets, warnings, publish } = releasePlan(
    name,
    action,
    process.env,
  )
  if (publish) for (const message of warnings) console.warn(message)
  const root = '.cloudflare/output/v1/'
  const worker = root + 'workers/default/'
  checkBuild(
    target,
    (await Bun.file(root + 'config.json').json()).buildContext,
    await Bun.file(worker + 'worker.config.json').json(),
  )
  const entry = entryScript(await Bun.file(worker + 'assets/index.html').text())
  const dir = mkdtempSync(join(tmpdir(), 'pixel-office-'))
  try {
    const path = join(dir, 'office.json')
    writeFileSync(path, JSON.stringify(secrets), { mode: 0o600, flag: 'wx' })
    const args = ['deploy', '--mode', target, '--prebuilt', '--secrets-file', path]
    if (publish) args.push('--message', 'GitHub ' + revision)
    else args.push('--dry-run')
    const childEnv = { ...process.env }
    for (const key of allWorkerSecrets) delete childEnv[key]
    if (!publish) {
      delete childEnv.CLOUDFLARE_API_TOKEN
      delete childEnv.CLOUDFLARE_ACCOUNT_ID
    }
    const result = spawnSync('./node_modules/.bin/cf', args, {
      env: childEnv,
      stdio: 'inherit',
      timeout: 180000,
    })
    if (result.status !== 0) throw new ReleaseError('Deployment failed')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }

  if (!publish) return
  // Allow for propagation. Do not print remote errors or follow the OAuth redirect.
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      await verifyOffice(origin, target, revision, entry)
      console.log('Verified', workers[target], revision)
      return
    } catch {
      if (attempt === 6) {
        throw new ReleaseError(
          'Post-deploy verification failed. Inspect the active Worker version before retrying.',
        )
      }
      await Bun.sleep(5000)
    }
  }
}

if (import.meta.main) {
  try {
    await release()
  } catch (error) {
    // Only local validation messages may reach the log.
    console.error(
      error instanceof ReleaseError ? error.message : 'Check the build output and HTTPS origins.',
    )
    process.exitCode = 1
  }
}

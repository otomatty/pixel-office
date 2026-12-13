import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Stryker } from '@stryker-mutator/core'
import { measure, minimumScore, mutationTargets } from './mutation-policy.ts'

function changedFiles(base: string) {
  const sha = execFileSync(
    'git',
    ['rev-parse', '--verify', '--end-of-options', base + '^{commit}'],
    { encoding: 'utf8' },
  ).trim()
  return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', sha + '...HEAD', '--'], {
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean)
}

function report(text: string) {
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n')
}

const base = process.env.MUTATION_BASE
const mutate = mutationTargets(base ? changedFiles(base) : undefined)
if (!mutate.length) {
  report('No mutation targets changed.')
} else {
  const mutants = await new Stryker({
    mutate,
    testRunner: 'command',
    // Keep the exhaustive 45-seat traversal in CI. The instrumented grid search
    // is tested on focused routes in navigation.test.ts on every mutant.
    commandRunner: { command: "bun test --bail --path-ignore-patterns='**/seats.test.ts' tests" },
    coverageAnalysis: 'off',
    concurrency: 2,
    timeoutMS: 5000,
    cleanTempDir: 'always',
    ignorePatterns: [
      'docs',
      'coverage',
      'reports',
      '.cloudflare',
      'test-results',
      'playwright-report',
    ],
    reporters: ['clear-text', 'html', 'json'],
    clearTextReporter: { reportMutants: false, reportTests: false },
    thresholds: { high: 90, low: 80, break: 80 },
  }).runMutationTest()

  const table = [
    '## Mutation testing',
    '| File | Score | Minimum | Killed | Timeout | Missed | Errors | Result |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  ]
  for (const file of mutate) {
    const results = mutants.filter((mutant) => resolve(mutant.fileName) === resolve(file))
    const { score, killed, timeouts, missed, errors, pass } = measure(
      results.map((mutant) => mutant.status),
      minimumScore[file],
    )
    table.push(
      `| ${file} | ${score.toFixed(2)}% | ${minimumScore[file]}% | ${killed} | ${timeouts} | ${missed} | ${errors} | ${pass ? 'Pass' : 'Fail'} |`,
    )
    if (!pass) process.exitCode = 1
  }
  report(table.join('\n'))
}

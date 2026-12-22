import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Stryker } from '@stryker-mutator/core'
import {
  measure,
  minimumScore,
  mutationTargets,
  overallMinimum,
  reviewChecks,
} from './mutation-policy.ts'

function changedFiles(base: string) {
  const sha = execFileSync(
    'git',
    ['rev-parse', '--verify', '--end-of-options', base + '^{commit}'],
    { encoding: 'utf8' },
  ).trim()
  const files = execFileSync(
    'git',
    ['diff', '--name-only', '--no-renames', '-z', sha + '...HEAD', '--'],
    {
      encoding: 'utf8',
    },
  )
    .split('\0')
    .filter(Boolean)
  const tests = execFileSync(
    'git',
    [
      'diff',
      '--no-color',
      '--no-renames',
      '-U0',
      sha + '...HEAD',
      '--',
      'tests/*.test.ts',
      'e2e/*.spec.ts',
    ],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  )
  const notes = reviewChecks(files, tests)
  if (notes.length) report('### レビューで確認する項目\n\n- ' + notes.join('\n- ') + '\n')
  return files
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
    // All tsconfig paths are local to the sandbox. Skip Stryker 10's path rewrite,
    // which depends on parseConfigFileTextToJson removed in TypeScript 7.
    tsconfigFile: '',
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
    thresholds: { high: 90, low: overallMinimum, break: overallMinimum },
  }).runMutationTest()

  const overall = measure(
    mutants.map((mutant) => mutant.status),
    overallMinimum,
  )
  const summary = `${overall.score.toFixed(2)}% (${overall.killed} killed, ${overall.timeouts} timed out, ${overall.missed} missed, ${overall.errors} errors)`
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=Mutation score::${summary}`)
  const table = [
    '## Mutation testing',
    '',
    summary,
    '',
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
    if (!pass) {
      process.exitCode = 1
      if (process.env.GITHUB_ACTIONS) {
        console.log(
          `::error file=${file},title=Mutation score::${score.toFixed(2)}% (minimum ${minimumScore[file]}%, ${killed} killed, ${errors} errors)`,
        )
      }
    }
  }
  report(table.join('\n'))
}

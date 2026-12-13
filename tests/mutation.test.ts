import { expect, test } from 'bun:test'
import { measure, minimumScore, mutationTargets } from '../scripts/mutation-policy'

test('PR は変更された対象だけを検証し、テストや共有設定を変更した場合は全件実行する', () => {
  const all = Object.keys(minimumScore)
  expect(mutationTargets()).toEqual(all)
  expect(mutationTargets(['docs/quality.md', 'README.md'])).toEqual([])
  expect(mutationTargets(['src/camera.ts', 'docs/camera.md'])).toEqual(['src/camera.ts'])
  for (const file of [
    'bun.lock',
    '.bun-version',
    '.github/actions/setup/action.yml',
    '.github/workflows/mutation.yml',
    'scripts/mutation-policy.ts',
    'tests/google.test.ts',
    'src/layout.ts',
  ]) {
    expect(mutationTargets([file, 'server/google.ts'])).toEqual(all)
  }
})

test('スコアの下限を丸めずに判定し、対象漏れや実行エラーは失敗にする', () => {
  expect(measure(['Killed', 'Killed', 'Killed', 'Timeout', 'Survived'], 80)).toMatchObject({
    score: 80,
    timeouts: 1,
    missed: 1,
    pass: true,
  })
  expect(measure(['Killed', 'NoCoverage'], 80).pass).toBe(false)
  expect(measure([], 80).pass).toBe(false)
  expect(measure(['Timeout'], 80).pass).toBe(false)
  expect(measure(['Killed', 'RuntimeError'], 80).pass).toBe(false)
  expect(measure(['Killed', 'Killed', 'Survived'], 66.67).pass).toBe(false)
})

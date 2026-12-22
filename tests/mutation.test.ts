import { expect, test } from 'bun:test'
import { measure, minimumScore, mutationTargets, reviewChecks } from '../scripts/mutation-policy'

test('PR の検証範囲外やテストの除外、基準画像・検査設定の変更を報告する', () => {
  expect(reviewChecks(['src/settings.ts', 'docs/quality.md'], "+test('追加', () => {})")).toEqual(
    [],
  )
  const notes = reviewChecks(
    ['src/devices.ts', 'e2e/visual.spec.ts-snapshots/day.png', 'scripts/coverage.ts'],
    "-test('以前の名前', () => {})\n+  test.skip('新しい名前', () => {})",
  )
  expect(notes).toHaveLength(5)
  expect(notes.join('')).not.toContain('新しい名前')
  expect(reviewChecks(['.github/workflows/ci.yml'], '+test.describe.only(')).toHaveLength(2)
  expect(reviewChecks([], '+  maxDiffPixelRatio: 0.01,')).toHaveLength(1)
  expect(reviewChecks([], "+  const fixture = 'maxDiffPixelRatio: 0.01'")).toEqual([])
  expect(reviewChecks([], "+  const fixture = 'test.skip()'")).toEqual([])
})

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

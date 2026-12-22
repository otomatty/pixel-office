// A change to a shared input or to the tests themselves can weaken more than one suite.
const shared = new Set([
  '.bun-version',
  '.node-version',
  '.github/workflows/mutation.yml',
  'bun.lock',
  'bunfig.toml',
  'package.json',
  'src/layout.ts',
  'src/seats.ts',
  'src/types.ts',
])

export const overallMinimum = 80
export const minimumScore: Record<string, number> = {
  'server/config.ts': 90,
  'server/google.ts': 90,
  'server/validation.ts': 90,
  'server/store.ts': 90,
  'server/room.ts': 95,
  'src/room-policy.ts': 90,
  'src/camera.ts': 90,
  'src/navigation.ts': 90,
  'src/proximity.ts': 95,
  'src/media-policy.ts': 90,
  'src/settings.ts': 90,
  'src/metrics.ts': 90,
}

export function mutationTargets(changed?: string[]) {
  const files = Object.keys(minimumScore)
  if (
    !changed ||
    changed.some(
      (file) =>
        shared.has(file) ||
        file.startsWith('scripts/mutation') ||
        file.startsWith('tests/') ||
        file.startsWith('.github/actions/setup/'),
    )
  )
    return files
  return files.filter((file) => changed.includes(file))
}

// A green job can still leave browser-only behavior outside the mutation run.
// Report review prompts without echoing diffs or untrusted filenames into CI.
export function reviewChecks(changed: string[], testDiff: string) {
  const notes: string[] = []
  if (
    changed.some(
      (path) => /^(src|server)\/.*\.ts$/.test(path) && !Object.hasOwn(minimumScore, path),
    )
  )
    notes.push(
      'ミューテーション対象外の実装が変わりました。対応する単体・ブラウザ試験を確認してください。',
    )
  if (/^-\s*(?:test|it|describe)\s*[.(]/m.test(testDiff))
    notes.push('テスト定義の削除や変更があります。従来の検証内容が残っているか確認してください。')
  if (/^\+[ \t]*(?:test|it|describe)(?:\.describe)?\.(?:skip|fixme|only|todo)\b/m.test(testDiff))
    notes.push('テストの除外や絞り込みが追加されました。理由と代替の検証を確認してください。')
  if (
    changed.some((path) => path.includes('-snapshots/')) ||
    /^[+-][ \t]*(?:threshold|maxDiffPixels|maxDiffPixelRatio)\s*:/m.test(testDiff)
  )
    notes.push('基準画像や画像比較の判定条件が変わりました。変更前後の描画を比較してください。')
  if (
    changed.some(
      (path) =>
        path.startsWith('.github/workflows/') ||
        path.startsWith('scripts/') ||
        ['playwright.config.ts', 'package.json', 'bunfig.toml'].includes(path),
    )
  )
    notes.push('検証や公開の設定が変わりました。対象、しきい値、使用する権限を確認してください。')
  return notes
}

// Stryker counts an infinite loop (Timeout) as detected. Never count tool failures as kills.
export function measure(statuses: string[], minimum: number) {
  const killed = statuses.filter((status) => status === 'Killed').length
  const timeouts = statuses.filter((status) => status === 'Timeout').length
  const missed = statuses.filter(
    (status) => status === 'Survived' || status === 'NoCoverage',
  ).length
  const total = killed + timeouts + missed
  const errors = statuses.length - total
  const score = total ? (100 * (killed + timeouts)) / total : 0
  return {
    killed,
    timeouts,
    missed,
    errors,
    score,
    pass: killed > 0 && errors === 0 && score >= minimum,
  }
}

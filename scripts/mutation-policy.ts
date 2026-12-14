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

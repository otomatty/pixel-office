import { appendFileSync, readFileSync } from 'node:fs'

// Bun's text summary averages percentages per file. Weight every measured line equally.
const minimum = 90
const required = new Set([
  'server/config.ts',
  'server/google.ts',
  'server/room.ts',
  'server/store.ts',
  'server/turn.ts',
  'server/validation.ts',
  'src/settings.ts',
  'src/metrics.ts',
  'src/room-policy.ts',
  'src/camera.ts',
  'src/navigation.ts',
  'src/proximity.ts',
  'src/media-policy.ts',
  'src/turn.ts',
])
let hit = 0
let found = 0
const lcov = readFileSync('coverage/lcov.info', 'utf8')
for (const record of lcov.trim().split('end_of_record')) {
  if (!record.trim()) continue
  const file = /^SF:(.+)$/m.exec(record)?.[1]?.replaceAll('\\', '/')
  const lines = Number(/^LF:(\d+)$/m.exec(record)?.[1])
  const covered = Number(/^LH:(\d+)$/m.exec(record)?.[1])
  if (!file || !(lines > 0 && covered >= 0 && covered <= lines)) {
    throw Error('Invalid LCOV record for ' + file)
  }
  required.delete(file)
  hit += covered
  found += lines
}
if (required.size) throw Error('Missing coverage for ' + [...required].join(', '))
const score = (100 * hit) / found
const result = `Line coverage ${score.toFixed(2)}% (${hit}/${found} lines, minimum ${minimum}%)`
console.log(result)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, result + '\n')
if (score < minimum) process.exitCode = 1

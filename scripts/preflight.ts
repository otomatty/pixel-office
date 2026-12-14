// Local validation only. Don't print file contents, secret values, or parse errors.
import { loginConfigured, parseIce, type Env } from '../server/config'
import { turnKey } from '../server/turn'

export const officeSecrets = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'ADMIN_EMAIL',
  'ICE_SERVERS',
] as const
export const turnSecrets = ['TURN_KEY_ID', 'TURN_KEY_API_TOKEN'] as const

export const allWorkerSecrets = [...officeSecrets, ...turnSecrets] as const

export function workerSecrets(target: 'staging' | 'production') {
  return target === 'staging' ? allWorkerSecrets : officeSecrets
}

export function preflight(input: unknown, requireTurn = false) {
  const errors: string[] = []
  const warnings: string[] = []
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { errors: ['設定ファイルは JSON オブジェクトにしてください。'], warnings }
  const values = input as Partial<Env>
  for (const key of officeSecrets) {
    const value = values[key]
    if (typeof value !== 'string' || !value.trim()) errors.push(key + ' に文字列の設定が必要です。')
    else if (value !== value.trim() && key !== 'ICE_SERVERS')
      errors.push(key + ' の前後に空白があります。')
  }
  if (Object.keys(values).some((key) => key === 'LOCAL_DEMO' || key.startsWith('VITE_'))) {
    errors.push('本番のシークレットから LOCAL_DEMO と VITE_ で始まる項目を外してください。')
  }
  if (errors.length) return { errors, warnings }
  if (!loginConfigured(values)) errors.push('ADMIN_EMAIL の形式を確認してください。')
  if (!values.GOOGLE_CLIENT_ID!.endsWith('.apps.googleusercontent.com'))
    warnings.push('Google Cloud でウェブアプリ用の OAuth クライアント ID を確認してください。')
  const cloudflare = turnKey(values)
  if ((requireTurn || turnSecrets.some((key) => key in values)) && !cloudflare)
    errors.push('TURN_KEY_ID と TURN_KEY_API_TOKEN をセットで確認してください。')
  const ice = parseIce(values.ICE_SERVERS, cloudflare?.token)
  if (!ice) errors.push('ICE_SERVERS の JSON 配列、接続先、認証情報を確認してください。')
  else if (ice.some((server) => !!server.credential))
    warnings.push(
      'TURN の認証情報が配布用の期限付きのものであることと、更新手順を確認してください。',
    )
  else if (!cloudflare)
    warnings.push('TURN が未設定です。異なるネットワーク間では通話できない場合があります。')
  return { errors, warnings }
}

export function httpsOrigin(url: string) {
  const origin = new URL(url)
  if (
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  )
    throw Error()
  return origin.origin
}

if (import.meta.main) {
  const [, , path, url] = Bun.argv
  try {
    if (!path || !url) throw Error()
    const origin = httpsOrigin(url)
    const { errors, warnings } = preflight(await Bun.file(path).json())
    for (const line of warnings) console.warn('注意  ' + line)
    for (const line of errors) console.error('エラー  ' + line)
    if (errors.length) process.exitCode = 1
    else {
      console.log('設定ファイルの形式を確認しました。外部サービスへの接続は行っていません。')
      console.log('Google に登録するリダイレクト URI  ' + origin + '/api/callback')
    }
  } catch {
    console.error('設定ファイルの JSON と公開先の HTTPS オリジンを確認してください。')
    console.error('使用例  bun run preflight /path/to/secrets.json https://office.example.org')
    process.exitCode = 1
  }
}

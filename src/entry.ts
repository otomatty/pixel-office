import { ArrowRight, Volume2 } from 'lucide'
import { deviceFields } from './forms'
import type { OfficeMedia } from './media'
import { slots, unavailable } from './readiness'
import type { Presence, Profile } from './types'
import { $, action, brand, escape, icon, portrait, presenceNames, ui } from './ui'

export function welcome(title: string, body: string) {
  ui.innerHTML = `<section class="welcome surface">${brand}<h1>${title}</h1>${body}</section>`
}
export function login(demo: boolean, invite: string | null, reason?: string | null) {
  const messages = new Map([
    [
      'setup',
      ['ログインの準備中です', '管理者に Google ログインと初回管理者の設定を依頼してください。'],
    ],
    [
      'denied',
      [
        'オフィスに入れません',
        '管理者に招待を依頼するか、招待されたアカウントでログインしてください。',
      ],
    ],
    [
      'cancelled',
      [
        'ログインをキャンセルしました',
        '入室するには、もう一度 Google アカウントを選択してください。',
      ],
    ],
    [
      'failed',
      [
        'ログインを完了できませんでした',
        '認証の期限切れや通信エラーの可能性があります。もう一度お試しください。',
      ],
    ],
  ])
  const [title, message] = messages.get(reason ?? '') ?? [
    invite ? 'オフィスに招待されました' : 'オフィスにログイン',
    '招待されたメールアドレスでログインしてください。',
  ]
  const link = '/api/login' + (invite ? '?invite=' + encodeURIComponent(invite) : '')
  welcome(
    title,
    `
    <div class="office-host">${escape(location.host)}</div>
    <p>${message}</p>
    ${
      reason === 'setup'
        ? '<a class="btn full" href="/">再読み込み</a>'
        : `<a class="btn primary full" href="${link}">${demo ? 'デモにログイン' : 'Google でログイン'} ${icon(ArrowRight)}</a>`
    }
    <details class="privacy"><summary>利用ルールとデータの扱い</summary>
      <p>招待制のオフィスです。録音・録画は禁止です。Google の確認済みメールアドレス、ユーザー ID、表示名をアカウントに使用します。</p>
      <p>見た目、設定、最後の位置と在席状況を保存します。チャットはメンバー全員が読め、30日間保存されます。</p>
      <p>アプリは通話や画面共有を保存しません。端末間で直接接続すると、相手に IP アドレスが伝わる場合があります。</p>
    </details>`,
  )
}

export function floorUnavailable() {
  welcome(
    'フロアを表示できません',
    `
    <p>3D オフィスには WebGL 2 が必要です。PC の Chrome または Edge を最新版に更新し、ブラウザのグラフィック アクセラレーションを有効にして再起動してください。</p>
    ${action('reload', '再読み込み', '再読み込み', 'btn primary full')}
    ${action('logout', 'ログアウト', 'ログアウト', 'row center')}`,
  )
}

export function refreshEntryProfile(me: Profile) {
  const row = $('#entry-profile', ui)
  if (!row) return
  row.innerHTML = `${portrait(me.avatar)}<div class="grow">${escape(me.name)}</div>${action('avatar', '見た目を変更', '見た目を変更', 'btn small')}`
}

export function prepareEntry(
  me: Profile,
  media: OfficeMedia,
  iceInvalid: boolean,
  setPresence: (presence: Presence) => void,
) {
  const limits = [...new Set(slots.map(unavailable).filter(Boolean))]
  welcome(
    '入室の準備',
    `
    <div class="person" id="entry-profile"></div>
    ${iceInvalid ? '<p class="warning">通話の中継設定に問題があります。直接接続できない相手には音声・映像が届きません。管理者にご連絡ください。</p>' : ''}
    ${limits.length ? '<p class="warning">' + limits.join(' ') + ' チャットは利用できます。</p>' : ''}
    <div id="preview"></div>
    <div class="device-check">${action('mic', 'マイクをオン', '')}${action('camera', 'カメラをオン', '')}<meter aria-label="マイク入力" min="0" max="1" value="0"></meter>${action('speaker', 'テスト音を再生', icon(Volume2, 17) + ' テスト音', 'btn small')}</div>
    <p id="device-error" role="alert" class="warning" hidden></p>
    ${deviceFields}
    <label class="field">在席状況<select name="presence">${Object.entries(presenceNames)
      .map(([k, label]) => '<option value="' + k + '">' + label + '</option>')
      .join('')}</select></label>
    <p>マイク・カメラはブラウザで許可すると使えます。8 m 以内の人に届きます。録音・録画は禁止です。</p>
    ${action('enter', 'オフィスに入る', 'オフィスに入る ' + icon(ArrowRight), 'btn primary full')}
    ${action('logout', 'ログアウト', 'ログアウト', 'row center')}`,
  )
  refreshEntryProfile(me)
  for (const kind of ['camera', 'mic'] as const) {
    const select = $<HTMLSelectElement>('select[name=' + kind + ']', ui)
    select.onchange = () => {
      $('#device-error').hidden = true
      me.settings[kind] = select.value
      void media.switchDevice(kind, select.value)
    }
  }
  const presence = $<HTMLSelectElement>('select[name=presence]')
  presence.value = me.presence
  presence.onchange = () => setPresence(presence.value as Presence)
}

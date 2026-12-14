# Cloudflare へのリリース

[CI](../.github/workflows/ci.yml) は標準では検証だけを行います。PR では公開用の認証情報を使いません。ステージングと本番には別の Worker を使い、各 Worker の Office（SQLite）にアカウント、位置、チャットを保存します。ステージングでの変更は本番にコピーされません。

| GitHub Environment | Worker | リポジトリ変数 |
| --- | --- | --- |
| staging | pixel-office-staging | STAGING_ORIGIN |
| production | pixel-office | PRODUCTION_ORIGIN |

## 初回設定

1. 管理者が Settings → Rules → Rulesets で [main 用のルール](../.github/main-ruleset.json)を読み込みます。既存のルールがある場合は保護内容を比較し、足りない項目だけを追加してください。main の削除と強制 push を禁止し、最新の main を取り込んだ PR、レビューのスレッド解決、GitHub Actions の5つのチェックを必須にします。デプロイはマージ後のため必須チェックに含めません。新規ルールの作成は下記でも行えます。

   ```sh
   gh api --method POST repos/{owner}/{repo}/rulesets --input .github/main-ruleset.json
   ```

2. Settings → Environments で `staging` と `production` を作成します。いずれも Deployment branches and tags でブランチ `main` だけを許可します。本番の承認を必要とする場合は production の Required reviewers に担当者を指定します。承認待ちの間は本番用の認証情報を使いません。
3. Settings → Secrets and variables → Actions → Variables に上表の HTTPS オリジンを両方設定します。パス、クエリ、認証情報を含めず、別々のホストを指定します。Google Cloud に各環境の `/api/callback` を登録し、各 URL が正しい Worker を指すよう Cloudflare 側で設定します。
4. Environment ごとに次の6個の Secrets を登録します。さらに staging にだけ TURN 用の2個を加えます。同名のリポジトリ共通 Secrets は作らず、ステージング用にはテスト用の OAuth クライアントと管理者を使ってください。

   | Secret | 用途 |
   | --- | --- |
   | CLOUDFLARE_ACCOUNT_ID | 対象の Cloudflare アカウント |
   | CLOUDFLARE_API_TOKEN | 対象アカウントの Workers Scripts を編集できるデプロイ用トークン |
   | GOOGLE_CLIENT_ID | Google ウェブアプリの OAuth クライアント ID |
   | GOOGLE_CLIENT_SECRET | 同じクライアントのシークレット |
   | ADMIN_EMAIL | 最初の管理者の Google アドレス |
   | ICE_SERVERS | [追加の接続先の JSON 配列](media.md)。直接接続のみ、または Cloudflare TURN だけを追加する場合は `[]` |
   | TURN_KEY_ID | staging 専用。Cloudflare Realtime → TURN で作成したキーの ID（`uid`） |
   | TURN_KEY_API_TOKEN | staging 専用。同じキーの作成時に一度だけ表示される秘密値（`secret`） |

   [Cloudflare の手順](https://developers.cloudflare.com/realtime/turn/generate-credentials/)に従って環境専用のキーを作成します。デプロイ用トークンと TURN の秘密値は別々に管理してください。秘密値は `ICE_SERVERS`、`VITE_` 変数、ログやチケットには入れません。キーを更新する際は両方の Secrets を差し替えて再公開し、新しい入室で中継テストが通ることを確認してから旧キーを廃止します。配布済み認証情報の有効期間と[料金](media.md#cloudflare-turn)も確認してください。

5. Actions → CI → Run workflow で main を選び、まず `staging` を実行します。テスト用アカウントで入室、[TURN 接続テスト](diagnostics.md#turn-接続テスト)、通話、管理操作を確認し、[公開前のチェック](release.md)を済ませてから `production` を選びます。production も同じコミットの staging を先に公開・検証します。本番のビルドには TURN 用の2項目を含めません。

## リリースの条件

- 手動実行は `deploy` の選択が優先されます。初期値の `none` は CI だけです。main 以外で公開ジョブは動きません。
- main への push 時に自動公開する場合だけ、リポジトリ変数 `CLOUDFLARE_AUTO_DEPLOY` に `staging` または `production` を設定します。最初は staging を推奨します。production を選ぶと、ステージングでの検証に成功した後、本番の保護条件に従って公開します。変数を削除すると以後の自動公開を止められます。
- PR では静的検査、単体テスト、ブラウザ・描画比較、ビルド・50接続、ミューテーションスコアを確認します。main では [4つの CI ジョブ](quality.md)の成功後に [公開ジョブ](../.github/workflows/deploy.yml)を実行します。
- 対象のコミットをチェックアウトし、環境ごとの配布物をビルドします。実際に送信する配布物を Miniflare と Chromium で検証し、テスト値を使ってドライランします。公開直前に main の先頭を再確認し、古い実行を止めます。環境ごとの公開は直列で実行します。
- [公開スクリプト](../scripts/release.ts)はビルドのモード、Worker 名、設定項目、必須の認証情報を確認します。アプリ用の項目（staging は6項目、production は4項目）だけを一時ファイルに書き込み、CLI 終了後に削除します。CLI の強制上書きは使いません。
- [公開後の確認](../scripts/verify.ts)では、匿名セッションの環境名とコミット、キャッシュ制御、デモ無効、ログイン準備、トップページと JS、Google への転送先を確認します。伝播を考慮して5秒間隔で最大6回試します。Google への転送は追跡しません。外部からのアクセスに Cloudflare Access などの追加認証が必要な環境では、この確認が通るよう検証経路を別途用意してください。

## ローカルでの検証

リポジトリ直下で次の順に実行します。どちらも Google との通信や Cloudflare へのアップロードを行いません。ビルドごとに同じ出力先が更新されるため、環境を切り替えたら再ビルドします。

```sh
bun run build --mode staging
node tests/production.mjs --browser
bun scripts/release.ts staging --dry-run
bun run test:production --browser
bun scripts/release.ts production --dry-run
```

## 直前の正常版に戻す

公開後の確認が失敗した場合、すでに新しい版が配信されている可能性があります。自動で巻き戻す処理はありません。

1. 自動公開用の変数を一時的に削除し、進行中・承認待ちの公開を確認します。障害のある環境、現在のバージョン、直前の正常なバージョンを Cloudflare の Deployments で特定します。Git のコミットと Cloudflare のバージョン ID は異なります。
2. 現在の SQLite スキーマを旧版が扱えることと、旧版の認証設定が有効なことを確認します。Durable Object の削除やストレージの初期化は行いません。互換性がない場合は修正版を用意します。
3. Cloudflare に認証済みの端末で、対象とバージョン ID を置き換え、まずドライランで確認します。

   ```sh
   worker=pixel-office-staging
   bunx cf workers deployments list --worker "$worker"
   previous='確認した正常版のバージョンID'
   versions=$(printf '[{"version_id":"%s","percentage":100}]' "$previous")
   bunx cf workers deployments create --worker "$worker" --strategy percentage --versions "$versions" --dry-run
   ```

4. 対象 Worker、バージョンと100%の配分を確認し、最後のコマンドから `--dry-run` を外して実行します。本番の Worker 名は `pixel-office` です。再ログイン、入室、既存データ、チャット、通話を確認し、修正を main に反映してから自動公開を再開します。

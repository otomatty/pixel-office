# 開発時の品質チェック

## ローカルで再現する

`.node-version` と `.bun-version` に記載したバージョンを使い、リポジトリのルートで実行します。Cloudflare や Google の認証情報は不要です。

```sh
bun install --frozen-lockfile
bun run check
bun run lint
bun run format:check
bun run test:coverage
```

インストール後は `bun run verify` で型、Lint、整形、単体テストとカバレッジの 4 コマンドをまとめて実行できます。

## GitHub Actions の確認方法

[CI](../.github/workflows/ci.yml) は PR、main への push、手動実行で次の4ジョブを並列実行します。PR を更新すると同じ PR の古い実行を取り消します。

| ジョブ | 確認内容 |
| --- | --- |
| Static checks | TypeScript の型、Vite+ の Lint とフォーマット。警告も修正対象です。 |
| Unit tests and coverage | Bun の単体テストと行カバレッジ。実行結果は Actions のジョブ概要、詳細は `unit-coverage` の成果物で確認できます。 |
| Browser and visual regression | Playwright で仮想機器の通話、画面共有、朝・夜の描画を確認した後、一時 TURN を経由する試験を別に実行します。 |
| Production build and capacity | 一時サーバーで50接続を検証し、公開用ビルドを Miniflare と Chromium で動かし、ステージングと本番の両方で Cloudflare のドライランを行います。 |

単体テストが読み込んだファイルを対象に、LCOV の実行行数の合計を計測行数の合計で割り、丸める前の値が **90%以上** であることを確認します。Bun のテキスト出力はファイルごとの割合を平均するため、数値が異なることがあります。ブラウザでのみ読み込む画面などはこの数値に含まれません。

[集計スクリプト](../scripts/coverage.ts) では認証、入力検証、保存、通信、位置決定、カメラ、経路探索、配信先判定、設定保存、診断用の集計処理の計測漏れも検出します。対象を移動・分割する場合は `required` も更新してください。ローカルでは `coverage/junit.xml` と `coverage/lcov.info` が出力され、Actions では14日間保存されます。

[共通セットアップ](../.github/actions/setup/action.yml) は Bun のダウンロードキャッシュを OS、CPU、Bun のバージョン、ロックファイルごとに再利用し、依存関係を毎回ロックファイルからインストールします。Dependabot が週1回、Actions と Bun の依存関係の更新を提案します。検証ジョブに公開用の認証情報は渡しません。main でのみ使える[公開ジョブと権限](deployment.md)は別に設定します。

## ブラウザ・配布物の確認

```sh
bunx playwright install --with-deps --no-shell chromium
bun run e2e
bun run e2e:relay
bun tests/capacity.ts
bun run test:production --browser
bunx cf deploy --prebuilt --dry-run
```

- CI はロックファイルに対応する Chromium を使用します。各テストは別のブラウザセッションを使い、同じ一時フロアで競合しないよう1ワーカーで実行します。CI では ICE 候補が見つからない場合もメディア受信の確認を必須とします。
- `bun run e2e:relay` には Docker と Bash を使います。[スクリプト](../scripts/test-relay.sh) がダイジェストで固定した coturn を起動し、ループバック上の一時 TCP ポートと毎回異なるパスワードでブラウザを接続します。終了時にはコンテナを停止します。`BASE_URL` は解除してください。
- `@relay` の 3 件で、中継パケットの往復、認証の再取得中の映像継続、カメラ・画面共有・音声の受信と停止を確認します。認証発行 API を模擬し、直接接続に切り替わらないよう中継を指定します。本番プロバイダーと社内・在宅回線の検証は[別途実施](release.md)します。
- 失敗時は Actions の `browser-failures` を7日間保存します。展開後に `bunx playwright show-report 展開先` で失敗した操作、トレース、画面と差分を確認できます。CI はデモ専用です。公開先や実際の認証情報を指定しないでください。
- [描画テスト](../e2e/visual.spec.ts)は800 × 500、画質「中」、日本時間の朝9時半と夜9時半に固定し、名前やボタンを除いて WebGL の出力を比較します。色差のしきい値は0.13、許容する画素数は0.3%です。見た目を意図的に変更した場合に限り、Linux で `bun run e2e e2e/visual.spec.ts --update-snapshots=changed` を実行し、両方の画像を目視確認してコミットします。通常実行では基準画像を作成・変更しません。
- 50接続試験では全員が同じ位置を5回ずつ送った場合も各相手に1回だけ届くことを確認します。全員の音声・映像負荷、実際の Google ログイン、インターネット越しの通話は[実環境で別途確認](release.md)します。

## ミューテーションテスト

PR では `Mutation score` のジョブ概要に、対象外の実装変更、テスト定義の削除や変更、除外の追加、基準画像・検査設定の変更を差分から抽出して表示します。レビューの手がかりとして使い、テスト名の変更なども人が確認してください。これらの案内はスコアの合否に影響しません。

[StrykerJS](https://stryker-mutator.io/docs/stryker-js/introduction/) が一度に1か所ずつ条件式や演算子を変更し、Bun のテストがその変更を検出できるかを調べます。テストが通ってしまった変更は HTML レポートの `Survived` から確認できます。

```sh
# 設定した対象ファイルをすべて検証する
bun run test:mutation

# ブランチの分岐点から HEAD までに変更された対象を検証する
MUTATION_BASE=origin/main bun run test:mutation
```

差分の判定にはローカルの Git 履歴を使います。未コミットの編集は対象選択に反映されないため、作業中の確認には全件実行を使ってください。

[Mutation testing](../.github/workflows/mutation.yml) は PR では比較元ブランチのコミットを基準に、変更した対象ファイル全体を検証します。テスト、共通の型やレイアウト、依存関係、実行環境、ミューテーション設定の変更時は全件実行します。対象がなければその旨をジョブ概要に表示します。手動実行と毎日 02:17（日本時間）の定期実行も全件が対象です。定期実行はワークフローが main に入ってから始まります。

| 検証対象 | 最低スコア |
| --- | ---: |
| 入退室・メッセージ `server/room.ts`、配信先・音量の判定 `src/proximity.ts` | 95% |
| 送信画質 `src/media-policy.ts`、設定・認証・入力検証・保存 `server/config.ts`、`server/google.ts`、`server/validation.ts`、`server/store.ts` | 90% |
| カメラ `src/camera.ts`、経路探索 `src/navigation.ts`、入室・ノックの位置とリアクション `src/room-policy.ts`、設定保存 `src/settings.ts`、[診断](diagnostics.md)の集計 `src/metrics.ts` | 90% |

全体で80%以上、かつ各ファイルが上表の基準を満たす必要があります。[対象と最低スコア](../scripts/mutation-policy.ts) はコードで管理します。Stryker の計算に従い、テスト失敗で検出した変更（Killed）とタイムアウト（Timeout）を検出数に含めます。計測対象の欠落、実行エラー、テスト失敗で検出した変更が0件のファイルがあれば失敗します。

- ジョブ概要にファイルごとの検出数、タイムアウト数、未検出数を出力します。成果物 `mutation-report` に HTML と JSON を14日間保存します。ローカルでは `reports/mutation/mutation.html` と `reports/mutation/mutation.json` に出力します。
- 未検出の変更を確認し、実際に挙動が変わる場合は、その入力と期待する結果を単体テストに追加します。タイムアウトが増えた場合は無限ループか実行環境の遅延かも確認してください。
- Bun は Stryker のコマンドランナーから呼び出します。計測コードを埋め込むと全45席の経路探索が長時間かかるため、`tests/seats.test.ts` は通常の単体テストで毎回実行し、ミューテーションでは `tests/navigation.test.ts` の短い経路で障害物、壁際、近道の判定を検証します。

### 画面と通話処理の分割時に調べた未検出の変更

初回の未検出48件には、休止復帰時の接続、期限・着席距離・投稿数の境界、デモの識別子、カメラの停止角、移動の遠回りなどが含まれていました。空き場所とリアクションの判定を共通化した後も `src/room-policy.ts` を検査します。設定保存は初回失敗、連続保存、退出、応答待ちの変更を個別に検査します。

診断の集計を追加する前の11ファイルの再計測で残った6件を次のように分類しました。いずれも検査から除外していません。

| 場所 | 変更と確認結果 |
| --- | --- |
| `server/config.ts`、`server/room.ts` 各1件 | JSON の解析失敗時に `catch` の早期終了を削除しても、直後の配列判定とイベント種別の判定で処理を終えます。不正な設定とメッセージを拒否するテストがあります。 |
| `src/room-policy.ts` 2件 | 円周探索の最後に開始方向をもう一度調べる変更と、16周目を省く変更です。現行フロアの50人入室、周囲が埋まったノック、範囲外からのフォールバックを検証しています。マップや定員の変更時には探索上限を再評価してください。 |
| `src/navigation.ts` 2件 | 探索キューの末尾を1回余分に調べる変更と、目的地までちょうど40 cmの地点も近道の候補に含める変更です。検証経路で到達可否や許容距離に差は出ていません。家具の配置が変わるときは角や狭い通路のテストを追加してください。 |

開発サーバーは `.stryker-tmp/` と `reports/mutation/` の変更を監視しません。テスト中に一時的な TypeScript 設定やレポートが生成・削除されても、利用中のページの再読み込みを避けられます。

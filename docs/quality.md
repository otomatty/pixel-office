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

## GitHub Actions の確認方法

[CI](../.github/workflows/ci.yml) は PR、main への push、手動実行で次の2ジョブを並列実行します。PR を更新すると同じ PR の古い実行を取り消します。

| ジョブ | 確認内容 |
| --- | --- |
| Static checks | TypeScript の型、Vite+ の Lint とフォーマット。警告も修正対象です。 |
| Unit tests and coverage | Bun の単体テストと行カバレッジ。実行結果は Actions のジョブ概要、詳細は `unit-coverage` の成果物で確認できます。 |

単体テストが読み込んだファイルを対象に、LCOV の実行行数の合計を計測行数の合計で割り、丸める前の値が **90%以上** であることを確認します。Bun のテキスト出力はファイルごとの割合を平均するため、数値が異なることがあります。ブラウザでのみ読み込む画面などはこの数値に含まれません。

[集計スクリプト](../scripts/coverage.ts) では認証、入力検証、保存、通信、カメラ、経路探索、配信先判定の計測漏れも検出します。対象を移動・分割する場合は `required` も更新してください。ローカルでは `coverage/junit.xml` と `coverage/lcov.info` が出力され、Actions では14日間保存されます。

[共通セットアップ](../.github/actions/setup/action.yml) は Bun のダウンロードキャッシュを OS、CPU、Bun のバージョン、ロックファイルごとに再利用し、依存関係を毎回ロックファイルからインストールします。Dependabot が週1回、Actions と Bun の依存関係の更新を提案します。CI にデプロイ権限はありません。

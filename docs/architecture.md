# 技術構成の案

以下は設計初期の比較資料です。実装では [Durable Object 内の SQLite](server.md) と [WebRTC の直接接続・TURN](media.md) を採用しました。D1、R2、SFU は使いません。

数値は検索結果に出た公式ページの要約によるもので、原文での確認はできていません
([決まっていないこと](open-questions.md) を参照)。

## 全体の構成

```mermaid
flowchart LR
  subgraph Browser[ブラウザ]
    R[three.js の描画]
    A[Web Audio の立体音響]
    W[WebRTC]
  end
  subgraph CF[Cloudflare]
    WK[Workers /api/*]
    DO[Durable Object フロア 1 つに 1 個]
    SFU[Realtime SFU]
    D1[(D1)]
    R2[(R2)]
  end
  G[Google ログイン]

  Browser -- "WebSocket 位置・在席・ノック・チャット" --> DO
  Browser -- "音声・映像・画面共有" --> SFU
  Browser -- "HTTPS" --> WK
  WK --> D1
  WK --> G
  DO -- "誰のトラックを取るかを決める" --> SFU
  DO --> D1
  R2 -. "絵とフロアのデータ(必要なら)" .-> Browser
```

| 部品           | 受け持つこと                                                                         |
| -------------- | ------------------------------------------------------------------------------------ |
| ブラウザ       | 描画(渋谷の試作のカメラ・切り取り・画質)、立体音響、音声と映像の送受信               |
| Workers        | `/api/*`。Google ログイン、招待、メンバー、設定の読み書き                            |
| Durable Object | フロアにいる人の位置と在席状況を持ち、全員に配る。近接の判定、ノック、チャットの配信 |
| Realtime SFU   | 音声・映像・画面共有の中継                                                           |
| D1             | メンバー、招待、見た目、設定、最後の場所と状態、チャットの履歴                       |
| R2             | 絵やフロアのデータが大きくなったときの置き場(MVP では使わない見込み)                 |

## 使う製品について分かっていること

### Realtime SFU(旧 Cloudflare Calls)

- 「部屋」の概念がありません。セッション(1 つの WebRTC 接続)とトラックだけがあり、
  誰が部屋にいるかはアプリ側で持ちます [^sfu-tracks]。
- 受信側は「送信者のセッション ID + トラック名」を指定して、欲しいトラックだけを取ります [^sfu-tracks]。
- サイマルキャスト(1 人が複数の画質を送り、受信側が選ぶ)に対応しています [^sfu-simulcast]。
- API は 1 セッションあたり毎秒 50 リクエストまでです。メディアが 30 秒届かないトラックは回収されます [^sfu-limits]。
- 料金は、Cloudflare からクライアントへ出る通信が 1 GB あたり 0.05 ドルで、毎月最初の 1,000 GB は無料です。
  クライアントから送る側は無料です [^sfu-pricing]。
- TURN は、SFU と一緒に使う場合は無料です [^turn]。

### RealtimeKit(採用しない案)

- SFU の上に載る SDK 群で、会議の参加・退出・ミュートなどを持ちます [^rtk]。
- 掲載されている単価は、音声 + 映像の参加者が 1 分 0.002 ドルです [^rtk-pricing]。
  20 人が月 160 時間いると 約 364 ドル/月になり、予算(月 5 千円)を大きく超えます。
- 「会議」単位の作りで、近い人だけ受け取る設計には SFU を直接使うほうが合います(公式の記述ではなく推測です)。

### Durable Objects

- WebSocket Hibernation API で、接続を保ったまま Durable Object をメモリから降ろせます [^do-ws]。
- 受信した WebSocket メッセージは、課金上 20 通を 1 リクエストと数えます。送信は無料です [^do-pricing]。
- 1 つの Durable Object は、毎秒 1,000 リクエストが目安の上限です [^do-limits]。
- Workers Free の無料枠は 1 日 10 万リクエストです [^do-pricing]。位置を毎秒 10 回送ると 20 人でも超えるので、
  Workers Paid(1 アカウント最低 5 ドル/月 [^workers-pricing])が前提になります。

### D1 と R2

- D1 の Paid は、読み取り 250 億行/月、書き込み 5,000 万行/月、保存 5 GB を含みます [^d1-pricing]。
- R2 は、月 10 GB まで無料で、転送料は掛かりません [^r2-pricing]。

### cf CLI

- `cf` CLI と `cloudflare.config.ts` を使います。2026-11-17 に 1.0 のリリース候補が出ています [^cf-rc] [^cf-docs]。
- 渋谷の試作がある [otomatty/dungeon-life](https://github.com/otomatty/dungeon-life) は、すでに cf CLI を使っています(その `AGENTS.md`)。Wrangler は追加しません。

## 一番難しい部分: 多人数の音声・映像

近接音声の公式の例は見つかりませんでした。いちばん近いのは、Durable Object が部屋の参加者とトラックを持つ
「Custom video room」の例です [^sfu-room]。この形を土台に、次の 3 つを自作します。

```mermaid
sequenceDiagram
  participant A as A さんのブラウザ
  participant DO as Durable Object
  participant SFU as Realtime SFU
  participant B as B さんのブラウザ

  A->>SFU: 音声・映像のトラックを送る
  A->>DO: 位置を送る(毎秒 数回〜10 回)
  B->>DO: 位置を送る
  DO->>DO: 距離を計算する
  Note over DO: A と B が「聞こえる距離」に入った
  DO->>B: A のトラックを取るよう知らせる
  B->>SFU: A のトラックを受け取る
  SFU->>B: A の音声・映像
  B->>B: 距離と向きで音量と左右を変える
  Note over DO: 離れたら、受け取るのをやめるよう知らせる
```

| 自作するもの   | 内容                                                                                      | 難しさ                                                           |
| -------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 近接の判定     | 距離(8 m 以内)から「誰のトラックを受け取るか」を決め、入れ替える                          | 境目で付いたり消えたりしないよう、入る距離と出る距離に差を付ける |
| 立体音響       | 受け取った音声を Web Audio に流し、距離で音量(3 m まで最大、8 m で 0)、向きで左右を変える | カメラが回るので、「左右」はカメラの向きを基準に計算する         |
| 映像の出し分け | 近い人だけ映像を受け取り、人数が多いときは低い画質を選ぶ                                  | 同時に映す人数の上限と、サイマルキャストの使い方を決める         |

そのほかの注意点:

- **人が集まったとき。** 20 人が 1 か所に集まると、1 人が 19 本の音声と映像を受け取ります。
  映像は「近い順に N 人まで」のように上限を決めます(N は [決まっていないこと](open-questions.md))。
- **裏にいるとき。** 描画を止めても、音声の受信と WebSocket は続けます。ブラウザは裏のタブのタイマーを遅くするので、
  位置の送信や再接続の動きを確かめる必要があります。
- **位置は保存しない。** 位置は Durable Object のメモリに置いて配るだけにします。
  保存するのは、出るときの「最後にいた場所」だけです(書き込みの量を増やさないため)。
- **位置の送り方。** 50 人が毎秒 10 回送ると、Durable Object の受信は毎秒 500 通で、目安の上限の半分です。
  動いていないときは送らない、送る回数を減らす、といった工夫の余地があります。

## 費用の試算

仮定: 平日 20 日、1 日 8 時間。1 人が平均 3 人の声を聞く。ビデオは 1 日 2 時間で 3 人分を受け取る。
画面共有は 1 日 1 時間で 4 人が見る。

| 項目                          | 20 人            | 50 人(同じ使い方)    |
| ----------------------------- | ---------------- | -------------------- |
| SFU の通信量                  | 約 354〜846 GB   | 約 885〜2,115 GB     |
| SFU の料金(1,000 GB まで無料) | 0 ドル           | 0〜約 56 ドル        |
| Workers Paid                  | 5 ドル           | 5 ドル               |
| Durable Object の超過         | 約 0.7 ドル      | 約 2 ドル            |
| 合計                          | **約 6 ドル/月** | **約 7〜63 ドル/月** |

- 幅は、ビデオの画質(180p で 150 kbps 〜 360p で 500 kbps)と画面共有(1.5〜2.5 Mbps)の仮定によります。
  音声は Opus の推奨値(全帯域の音声で 28〜40 kbit/s [^opus])を基にしています。
  360p と画面共有のビットレートは目安で、出典は未確認です。
- **20 席のフロアなら、月 5 千円に収まる見込みです。**
  50 人が同じ使い方をし、ビデオを高い画質にすると超えます。その場合は、映像の画質と人数の上限で調整します。
- ドルと円の換算は、試算のときに確かめます。

## コードの置き場所

このリポジトリ(`pixel-office`)に置きます。[otomatty/dungeon-life](https://github.com/otomatty/dungeon-life)(ゲーム)のブランチ `claude/relaxed-pascal-j4iu6o` にある渋谷の試作から、次を持ってきます。
縮尺は 1 単位 = 1 m に変えるので、距離や高さの数値は合わせ直します。

| 持ってくるもの               | 元のファイル(`prototypes/shibuya/src/`) |
| ---------------------------- | --------------------------------------- |
| カメラの回転・距離・見下ろし | `shared/orbit.ts`、`input.ts`           |
| 視線を遮る物の切り取り       | `shared/cutaway.ts`、`occlusion.ts`     |
| 画質の段階と自動の切り替え   | `shared/quality.ts`                     |

[^sfu-tracks]: [Sessions and Tracks(Cloudflare Realtime SFU)](https://developers.cloudflare.com/realtime/sfu/concepts/sessions-tracks/)

[^sfu-simulcast]: [Simulcast(Cloudflare Realtime SFU)](https://developers.cloudflare.com/realtime/sfu/features/simulcast/)

[^sfu-limits]: [Limits(Cloudflare Realtime SFU)](https://developers.cloudflare.com/realtime/sfu/limits/)

[^sfu-pricing]: [Pricing(Cloudflare Realtime SFU)](https://developers.cloudflare.com/realtime/sfu/platform/pricing/)

[^sfu-room]: [Custom video room の例(Cloudflare Realtime SFU)](https://developers.cloudflare.com/realtime/sfu/examples/video-room/)

[^turn]: [TURN Service(Cloudflare Realtime)](https://developers.cloudflare.com/realtime/turn/)

[^rtk]: [RealtimeKit(Cloudflare)](https://developers.cloudflare.com/realtime/realtimekit/)

[^rtk-pricing]: [RealtimeKit の料金(Cloudflare)](https://developers.cloudflare.com/realtime/realtimekit/pricing/)

[^do-ws]: [Use WebSockets(Cloudflare Durable Objects)](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)

[^do-pricing]: [Pricing(Cloudflare Durable Objects)](https://developers.cloudflare.com/durable-objects/platform/pricing/)

[^do-limits]: [Limits(Cloudflare Durable Objects)](https://developers.cloudflare.com/durable-objects/platform/limits/)

[^workers-pricing]: [Pricing(Cloudflare Workers)](https://developers.cloudflare.com/workers/platform/pricing/)

[^d1-pricing]: [Pricing(Cloudflare D1)](https://developers.cloudflare.com/d1/platform/pricing/)

[^r2-pricing]: [Pricing(Cloudflare R2)](https://developers.cloudflare.com/r2/pricing/)

[^cf-docs]: [cf CLI のドキュメント(Cloudflare)](https://developers.cloudflare.com/cf/)

[^cf-rc]: [cf CLI のリリース候補(Cloudflare の変更履歴)](https://developers.cloudflare.com/changelog/post/2026-11-17-release-candidate/)

[^opus]: [RFC 7587: RTP Payload Format for the Opus Speech and Audio Codec、3.1.1 節](https://www.rfc-editor.org/rfc/rfc7587)

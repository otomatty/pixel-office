# コンセプト

## 一言で

**HD-2D 風の立体オフィスを歩き、近づくと話せるバーチャルオフィス。**
自社・身内のチームが、業務時間中ずっと開いたままにしておく場所を作ります。

## 解決したい困りごと

```mermaid
flowchart LR
  P1[平面で味気ない] --> S1[立体の空間とカメラ]
  P2[話しかけにくい] --> S2[在席状況とノック]
  P2 --> S3[音の自然さ]
  P3[重い・不安定] --> S4[開きっぱなしでも軽い]
```

| 困りごと       | 何が起きているか                                               | このプロダクトの答え                                         |
| -------------- | -------------------------------------------------------------- | ------------------------------------------------------------ |
| 平面で味気ない | 平面図とアイコンでは居る実感がわかず、開きっぱなしにしなくなる | ドット絵のキャラクターで立体のオフィスを歩き、カメラを回せる |
| 話しかけにくい | 相手がいま話しかけてよい状態か分からない                       | 在席状況を頭上に出す。離れた相手にはノックで呼びかける       |
| 重い・不安定   | 開いたままにすると PC が重くなる、音声が途切れる               | タブが裏にあるあいだは 3D の描画を止め、音声と通知だけにする |

## 差別化点

4 つとも狙います。

| 差別化点           | 中身                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------- |
| 立体の空間とカメラ | 主人公を中心に回るカメラ(Q / E で 45 度、ドラッグ、ホイール、R / F)。渋谷の試作と同じ |
| 音の自然さ         | 距離でなめらかに小さくなり、左右の向きも分かる音声(立体音響)                          |
| 軽さ               | 裏にいるあいだは描画を止める。画質は低・中・高と自動                                  |
| 話しかけやすさ     | 在席状況がひと目で分かり、声をかける前の一歩としてノックがある                        |

「軽さ」は、古い PC で動くことではなく、**最近の PC で開きっぱなしにしても負担が小さいこと**を指します
(対応環境は、ここ 2〜3 年の PC です)。

## 成功の定義

MVP を出して、**チームが業務時間中ずっとタブを開いておき、近づいて声をかける会話が毎日起きる**こと。

会議をここで完結させること(別の会議ツールを開かない)は、MVP の成功の条件には入れません。

## 既存のサービスとの比較(機能の観点)

名前・画面・絵・UI はまねません。機能だけを比べます。

| 観点           | oVice                                                         | Gather                                            | このプロダクト(MVP)                         |
| -------------- | ------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------- |
| 空間の作り     | 背景画像 1 枚の上にアバターと物を置く [^space]                | タイルのマップ [^gather-move]                     | 立体のフロア。カメラを回せる                |
| 音声の届き方   | 円の範囲 + アバターの向き + 距離による音量 [^circle] [^voice] | タイルの距離(5 で始まり 2 で完全) [^gather-audio] | 距離でなめらかに減衰 + 左右の向き(立体音響) |
| 閉じた部屋     | 会議室(鍵、入室リクエスト、予約、録画) [^room]                | プライベートエリア [^gather-audio]                | MVP の後                                    |
| 呼びかけ       | 呼び出し、肩たたき、相手が空くのを待つ通知 [^quick] [^await]  | 未確認                                            | ノック                                      |
| 在席状況       | あり [^status]                                                | 未確認                                            | あり(頭上に出す)                            |
| スマートフォン | アプリあり(自分の画面共有は不可) [^go]                        | iOS アプリあり [^gather-start]                    | MVP の後                                    |
| 外部連携       | Slack、Google カレンダー、Teams [^slack] [^gcal] [^teams]     | Google カレンダー [^gather-cal]                   | MVP の後                                    |
| 同時接続       | 50 / 200 / 500 人(スペースの大きさで決まる) [^space]          | 250 人(2.0) [^gather-compare]                     | 〜50 人                                     |
| 料金           | 50 人のスペースが年払いで月 7,315 円 [^entry]                 | 年払いで 1 人月 12 ドル [^gather-price]           | 運用費 月 5 千円まで(自社で使う)            |

- oVice の 3D 機能の発表は、2025〜2026 年のリリースノートからは見つかりませんでした(未確認) [^release]。
- 「上位互換」と言えるのは、MVP の時点では **空間の立体さ・音の自然さ・開きっぱなしの軽さ**の 3 点です。
  会議室・録画・外部連携・スマートフォンは既存のサービスにあり、MVP にはありません。機能の数では下回ります。

[^space]: [Choose the Space Size(oVice ヘルプ)](https://help.ovice.com/hc/en-us/articles/9559105365145-Choose-the-Space-Size)

[^circle]: [Proximity Circles(oVice ヘルプ)](https://help.ovice.com/hc/en-us/articles/9413886087961-Proximity-Circles)

[^voice]: [Voice Conversations(oVice ヘルプ)](https://help.ovice.com/hc/en-us/articles/9412635472921-Voice-Conversations)

[^room]: [Use of Meeting Rooms(oVice ヘルプ)](https://help.ovice.com/hc/en-us/articles/35941946523545-Use-of-Meeting-Rooms)

[^quick]: [View User Information / Quick Actions(oVice ヘルプ)](https://help.ovice.com/hc/en-us/articles/32383049045913-View-User-Information-Quick-Actions)

[^await]: [Await(oVice ヘルプ)](https://help.ovice.com/hc/en-us/articles/43588340950681-Await)

[^status]: [User Status(oVice ヘルプ)](https://help.ovice.com/hc/en-us/articles/17160822665241-User-Status)

[^go]: [What's ovice Go(oVice ヘルプ)](https://help.ovice.com/hc/en-us/articles/44673255776665-What-s-ovice-Go)

[^slack]: [Slack Integration(oVice ヘルプ)](https://help.ovice.com/hc/en-us/articles/28581663458585-Slack-Integration)

[^gcal]: [Google Calendar Status Integration(oVice ヘルプ)](https://help.ovice.com/hc/en-us/articles/33718995815065-Google-Calendar-Status-Integration)

[^teams]: [Microsoft Teams Calendar Integration(oVice ヘルプ)](https://help.ovice.com/hc/en-us/articles/9558099093529-Microsoft-Teams-Calendar-Integration)

[^entry]: [Entry プランの料金(oVice)](https://www.ovice.com/ja/pricing/entry)

[^release]: [Release Notes(oVice ヘルプ)](https://help.ovice.com/hc/en-us/sections/12995266722841-Release-Notes)

[^gather-move]: [Looking & Moving Around the Office(Gather サポート)](https://support.gather.town/hc/en-us/articles/28117126107668-Looking-Moving-Around-the-Office)

[^gather-audio]: [Overview of Spatial Audio & Video(Gather サポート)](https://support.gather.town/articles/4624155403-overview-of-spatial-audio-video)

[^gather-start]: [Getting Started Guide(Gather サポート)](https://support.help.gather.town/articles/1982412443-getting-started-guide)

[^gather-cal]: [Google Calendar Integration(Gather サポート)](https://support.gather.town/articles/9748985622-google-calendar-integration-chrome-extension)

[^gather-compare]: [Compare(Gather)](https://www.gather.town/compare)

[^gather-price]: [Pricing(Gather)](https://www.gather.town/pricing)

# research desk

[![CI](https://github.com/nonakayasuo/research-desk/actions/workflows/ci.yml/badge.svg)](https://github.com/nonakayasuo/research-desk/actions/workflows/ci.yml)

研究テーマに合う論文とニュースを集め、候補を Discord に送り、👍 を付けたものだけを読む一覧に入れる道具。
A small research inbox: collect papers (OpenAlex / arXiv) and news (Google News / RSS), push candidates to Discord, and pull back only what you 👍.

```
収集（OpenAlex・arXiv・Google ニュース・RSS）
   ↓ 週 1 回
Discord に候補を 1 件 1 通で送る（日本語の紹介つき）
   ↓ 読みたいものに 👍
画面（論文／ニュース）の「採用」に入る → 読了・メモ・カード画像・つながりの図
```

手元に「未処理」を溜めないのが方針です。送った候補も送らなかった候補も手元から外し、`dismissed.json` に記録して二度と取り込みません。

## はじめかた

必要なもの: [Bun](https://bun.sh) 1.3 以上（画面の Next.js も Bun で動かす）。Discord に送るなら、自分だけが読むサーバーとチャンネル。

1. **入れる**
   ```bash
   bun install
   cp .env.example .env
   ```
2. **設定の雛形を写す**：`bun run init` で [examples/config/](./examples/config/) が `data/config/` に写される（既にあるファイルは触らない）
3. **研究テーマに合わせて書き換える**：雛形は作者のテーマ（気候変動 × 偽情報）になっている。最低限、次の 3 つを自分のものにする
   - `papers.yaml` の `topic`・`queries`（検索語と分類）・`categories`（分類の名前と、関係あるとみなす条件）
   - `news.yaml` の `queries`・`outlets`（使わないなら `google_news.enabled: false` と `outlets: []`）
   - `candidates.json` の `adopt_user_ids`（自分の Discord ユーザー ID）
4. **Discord を用意する**
   - 送り先チャンネルの「連携サービス → ウェブフック」で Webhook を作り、URL を `.env` の `RESEARCH_CANDIDATES_WEBHOOK_URL` に
   - 👍 を読むには [Discord の開発者ポータル](https://discord.com/developers/applications)で自分の Bot を作り、トークンを `DISCORD_BOT_TOKEN` に。Bot をサーバーに招待し、送り先チャンネルの「チャンネルを見る」「メッセージ履歴を読む」を許可する
5. **試す**
   ```bash
   bun run candidates --dry-run   # 収集も送信もせず、送る内容だけ表示（外部の API は呼ばない）
   bun run candidates --force     # 収集 → Discord に送信
   bun run dev                    # 画面 http://localhost:8770
   ```
   読みたい候補に 👍 を付けると、**次の実行**（`bun run candidates --force --no-collect` でもよい）で画面の「採用」に入る
6. **毎週動かす**（macOS）：`bun run schedule:install`

| 設定ファイル | 中身 |
| --- | --- |
| `papers.yaml` | 研究テーマ（`topic`）、分類の名前と関連度の条件（`categories`）、OpenAlex・arXiv の検索語と分野、取得上限、和訳のモデル |
| `guardrails.yaml` | 照合の厳しさ、スコアの上限、除外する論文（blocklist） |
| `news.yaml` | Google ニュースを使うか、検索語、媒体の RSS、並び順の重み |
| `candidates.json` | 1 回に送る本数、取り込みに使う絵文字、取り込む期間、👍 を数える人（`adopt_user_ids`） |
| `jev-labels.yaml` | 関連度判定の検証（Jev）で使う正解ラベル（任意） |

## データの置き場所

既定はリポジトリ直下の `data/`（git 管理外）。別の場所（自分のノートのリポジトリなど）に置くなら `.env` に書きます。

```
RESEARCH_DESK_DATA=~/my-notes/research
RESEARCH_DESK_ENV_FILE=~/my-notes/.env   # 鍵を別の .env にまとめているとき（任意）
```

```
$RESEARCH_DESK_DATA/
  papers/      papers.json（本体）・papers.manual.json（手で足す論文）・dismissed.json・bibliography.md・network.json（つながりの図）など
  news/        articles.json・dismissed.json
  candidates/  posted.json（Discord に送った候補の記録）
  config/      上の設定ファイル
```

## 鍵（`.env`）

| 変数 | 用途 | 無いとき |
| --- | --- | --- |
| `OPENALEX_API_KEY` | OpenAlex の専用枠 | 共有の無料枠で動く（使い切ると止まる） |
| `OPENROUTER_API_KEY` | 要旨の和訳、Discord に送る候補の日本語紹介 | 原文の抜粋を送る |
| `RESEARCH_CANDIDATES_WEBHOOK_URL` | 候補の送り先（Discord の Webhook） | 送信できない |
| `DISCORD_BOT_TOKEN` | 👍 を読む。Bot を送り先のチャンネルに入れ、「チャンネルを見る」「メッセージ履歴を読む」を許可する | 送信だけ行い、取り込みは飛ばす |

## コマンド

| コマンド | 中身 |
| --- | --- |
| `bun run init` | 設定の雛形を `config/` に写す |
| `bun run dev` / `bun run open` | 画面を起動する（`open` は起動してブラウザで開く） |
| `bun run papers:collect` | 論文を集め、検証し、`bibliography.md` を書き出す |
| `bun run papers:enrich` | 被引用数・掲載誌などを取り直す |
| `bun run papers:translate` | 要旨を和訳する（訳済みは飛ばす） |
| `bun run papers:validate` | 照合の検査とレポート |
| `bun run papers:network` | 「採用」「読了」の論文の引用・共著・所属を OpenAlex から引き、「つながり」の図（`/network`）のデータを作る（`candidates` の最後にも自動で走る。`--refresh` で取り置きを捨てて引き直す） |
| `bun run news:collect` / `news:rank` | ニュースを集める／点数だけ付け直す |
| `bun run candidates` | 👍 の取り込み → 収集 → Discord に送信 → 手元の未処理を外す（週 1 回。`--dry-run`・`--force`・`--no-collect`・`--clear`） |
| `bun run schedule:install` | `candidates` を毎週日曜 7:30 に動かす（macOS の launchd。曜日は `-- --weekday 1` のように 0=日〜6=土 で変える。`schedule:uninstall` で外す） |
| `bun run test` / `bun run typecheck` | テストと型チェック |

## 構成

| パス | 中身 |
| --- | --- |
| `packages/papers` | 論文の収集（OpenAlex・arXiv）、関連度の判定、照合、優先度、和訳、書き出し |
| `packages/news` | ニュースの収集（Google ニュースの RSS 検索・媒体の RSS）、重複のまとめ、並び順の点数 |
| `packages/candidates` | Discord への送信と 👍 の取り込み |
| `packages/shared` | データと設定の置き場所、`.env` の読み込み |
| `app` | 画面（Next.js）。論文とニュースの一覧・詳細、状態の切り替え、メモ、カード画像、論文どうしのつながりの図（d3） |

収集の方針と設定の詳細は [docs/papers.md](./docs/papers.md)（関連度判定・査読論文の比率・Jev との比較・和訳）と [docs/news.md](./docs/news.md)（取得元・並び順の点数）。

## 外部サービスと注意

- **画面は自分の PC だけで使う前提**です。認証が無いので、`127.0.0.1`（自分の PC）でだけ待ち受ける
- **Discord**：送るのは論文・記事の題名・リンク・要旨や抜粋の一部と日本語の紹介。読むのは送ったメッセージに付いたリアクション（押した人の ID）だけで、手元には採用したかどうかだけを残す（`candidates/posted.json`）。自分だけが読むチャンネルで使い、Bot は自分で作ったものを使う。[Discord 開発者規約](https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service)に従う
- **Google ニュース**：RSS 検索は個人のフィードリーダー用途に限られる。集めた見出しを公開・再配布しない。共有のチャンネルに流さない。不要なら `news.yaml` の `google_news.enabled: false` で止められる
- **媒体の RSS**：見出し・リンク・媒体・日時・短い抜粋だけを保存し、本文は取得も保存もしない。各媒体の利用条件に従う
- **OpenAlex**：論文のメタデータは [CC0](https://openalex.org/about)。鍵（`OPENALEX_API_KEY`）が無いと共有の無料枠になる
- **arXiv**：Thank you to arXiv for use of its open access interoperability.（[arXiv API の案内](https://info.arxiv.org/help/api/index.html)）
- **OpenRouter**：要旨の和訳と Discord の紹介文で、題名と要旨を送る。鍵が無ければ使わない
- このリポジトリの MIT ライセンスはコードだけに及ぶ。集めた論文・記事のデータは、それぞれの提供元の条件に従う

## ライセンス

[MIT](./LICENSE)

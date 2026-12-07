# research desk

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

```bash
bun install
cp .env.example .env      # 鍵と送り先を書く（下の表）
bun run papers:collect    # 論文を集める
bun run news:collect      # ニュースを集める
bun run dev               # http://localhost:8770
```

初回の実行で `data/config/` に [examples/config/](./examples/config/) の雛形が写されます。研究テーマに合わせて検索語を書き換えてください。

| 設定ファイル | 中身 |
| --- | --- |
| `papers.yaml` | OpenAlex・arXiv の検索語とカテゴリ、取得上限、関連度の下限、和訳のモデル |
| `guardrails.yaml` | 照合の厳しさ、スコアの上限、除外する論文（blocklist） |
| `news.yaml` | Google ニュースの検索語、媒体の RSS、並び順の重み |
| `candidates.json` | 1 回に送る本数、取り込みに使う絵文字、取り込む期間 |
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

## 注意

- ニュースは見出し・リンク・媒体・日時・短い抜粋だけを保存し、本文は取得も保存もしません。Google ニュースの RSS は個人のフィードリーダー用途に限られるので、集めたものを公開・再配布しないでください。
- 画面はローカルで使う前提です。認証はありません。

## ライセンス

[MIT](./LICENSE)

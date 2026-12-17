# research desk

[![CI](https://github.com/nonakayasuo/research-desk/actions/workflows/ci.yml/badge.svg)](https://github.com/nonakayasuo/research-desk/actions/workflows/ci.yml)

研究テーマに合う論文を集め、候補を画面の受信箱（または Discord）に届け、選んだものだけを文献庫に溜めて、論文どうしのつながりを分析する道具。分野は問いません。
A small research inbox for any field: collect papers (OpenAlex, arXiv, PubMed, Crossref, Semantic Scholar), pick what to read, keep a library, and map how papers connect. News and social media analysis are optional modules.

| いつでも使う（核） | 研究に合わせて足す（設定 → 機能） |
| --- | --- |
| 論文の収集（OpenAlex・arXiv、分野に合わせて PubMed・Crossref・Semantic Scholar）・受信箱・文献庫（読了・メモ・コレクション・タグ・PDF・カード画像）・参考文献と被引用をたどる・著者と掲載誌を追いかける・つながりの図（まとまり・年ごとの流れ・中心の著者と掲載誌・トピック、コレクションごと、GraphML・VOSviewer に書き出し）・書き出し（RIS・BibTeX・CSV） | **ニュース**（Google ニュース・媒体の RSS）／ **SNS**（Bluesky・X の投稿の収集と広がりの分析。計算社会科学向け） |

新しく始めると論文だけで動き、ニュースと SNS は「設定 → 機能」で入れたときだけ出ます（今までのデータで使っている人は、全部入りのまま）。文献庫として汎用化した設計（取り込み・コレクション・引用をたどる発見・関係の分析）は [docs/library-design.md](./docs/library-design.md)。文献の整理はこのアプリの中で完結させ、Zotero などとは RIS・BibTeX のファイルで出し入れします。

```
収集（OpenAlex・arXiv、入れていれば PubMed・Crossref・Semantic Scholar。ニュースを入れていれば Google ニュース・RSS も）
   ↓ 週 1 回
画面の受信箱（論文／ニュースの「未処理」）に届く ─ または ─ Discord に 1 件 1 通で送る（日本語の紹介つき）
   ↓ 画面で「採用」を押す                                ↓ 読みたいものに 👍
画面（論文／ニュース）の「採用」に入る → 読了・メモ・カード画像・つながりの図
```

手元に「未処理」を溜めないのが方針です。送った候補も送らなかった候補も手元から外し、`dismissed.json` に記録して二度と取り込みません。

## はじめかた

画面だけで使う人は [使い方の手引き（docs/guide.md）](./docs/guide.md) を見てください。初めて開くと「はじめかた」の画面が出て、架空の見本のデータで全部の画面を試せます。

必要なもの: [Bun](https://bun.sh) 1.3 以上（画面の Next.js も Bun で動かす）。Discord に送るなら、自分だけが読むサーバーとチャンネル。

1. **入れる**
   ```bash
   bun install
   cp .env.example .env
   ```
2. **設定の雛形を写す**：`bun run init` で [examples/config/](./examples/config/) が `data/config/` に写される（既にあるファイルは触らない）。雛形は分野を問わない空の形で、新しく始めるときは機能を「論文だけ」にする（`config/modules.json`）
3. **研究テーマを書く**：画面の「設定」（右上の歯車、`/settings`）の「研究テーマ」で、研究テーマ（英語で 1〜2 文）・分類・論文の検索語を書く（鍵・機能・データの置き場所もここで入れられる）。検索語が無いまま「候補を集める」を動かすと、集めずに止まって、書くように言う。書き方の例は [examples/themes/](./examples/themes/)（作者のテーマ：気候変動 × 偽情報）。ファイルを直接直すなら
   - `papers.yaml` の `topic`・`queries`（検索語と分類）・`categories`（分類の名前と、関係あるとみなす条件）
   - ニュースを入れたら、`news.yaml` の `queries`・`outlets`（媒体の RSS）
   - Discord に届けるなら、`candidates.json` の `adopt_user_ids`（自分の Discord ユーザー ID）
4. **届け先を選ぶ**：既定は画面の受信箱（`candidates.json` の `"delivery": "app"`）。届いた候補は論文・ニュースの「未処理」に入り、`adopt_window_days` 日（既定 28 日）のうちに採用・却下しなかったものは外れる。Discord に届けるなら「設定 → 研究テーマ → 候補を届ける」で Discord を選び（`"delivery": "discord"`）、次を用意する。`delivery` を書いていない設定ファイルは Discord として動く
   **Discord を使うとき**
   - 送り先チャンネルの「連携サービス → ウェブフック」で Webhook を作り、URL を `.env` の `RESEARCH_CANDIDATES_WEBHOOK_URL` に
   - 👍 を読むには [Discord の開発者ポータル](https://discord.com/developers/applications)で自分の Bot を作り、トークンを `DISCORD_BOT_TOKEN` に。Bot をサーバーに招待し、送り先チャンネルの「チャンネルを見る」「メッセージ履歴を読む」を許可する
5. **試す**
   ```bash
   bun run candidates --dry-run   # 収集も送信もせず、送る内容だけ表示（外部の API は呼ばない）
   bun run candidates --force     # 収集 → 候補を届ける（受信箱か Discord）
   bun run dev                    # 画面 http://localhost:8770
   ```
   受信箱なら、届いた候補を画面の「未処理」で採用・却下する。Discord なら、読みたい候補に 👍 を付けると、**次の実行**（`bun run candidates --force --no-collect` でもよい）で画面の「採用」に入る
6. **毎週動かす**：画面の「仕事」（`/jobs`）で、決まった時刻に動かす予定を入れる（画面のサーバーが動いているあいだに動く。逃した回は次に起動したときに取り戻す）。macOS で画面を開いていないときも動かすなら `bun run schedule:install`（launchd）

| 設定ファイル | 中身 |
| --- | --- |
| `modules.json` | 使う機能（`news`・`sns` の入り切り）。画面の「設定 → 機能」で変える。無いときは、`papers.yaml` があれば全部入り、無ければ論文だけ |
| `papers.yaml` | 研究テーマ（`topic`）、分類の名前と関連度の条件（`categories`）、OpenAlex・arXiv などの検索語と分野、使う収集元（`sources`）、取得上限、和訳のモデル |
| `guardrails.yaml` | 照合の厳しさ、スコアの上限、除外する論文（blocklist）、「査読あり・上位」と表示する掲載先の名簿（自分の分野の上位誌を足す） |
| `news.yaml` | ニュース（機能を入れたとき）：Google ニュースを使うか、検索語、媒体の RSS、並び順の重み |
| `candidates.json` | 1 回に送る本数、取り込みに使う絵文字、取り込む期間、👍 を数える人（`adopt_user_ids`） |
| `jev-labels.yaml` | 関連度判定の検証（Jev）で使う正解ラベル（任意） |
| `sns.yaml` | SNS（機能を入れたとき）の投稿の収集：使うサービス、保存してよい日数（`retention_days`）、検索の上限、既定のキーワード、本文を Jev に送ってよいサービス（`classify.external_send`）（任意） |
| `codebooks/*.yaml` | SNS の投稿の分類の問いと定義（コードブック）。雛形は `codebooks/example.yaml`（任意） |

## 書き出す

画面の右上の「書き出す」から、ファイルで落とせます。

- 論文：「採用」「読了」の論文を RIS（Zotero・EndNote・Mendeley）か BibTeX（LaTeX）で。却下以外のすべても選べる
- ニュース：「採用」「読了」の記事を CSV（Excel・R・SPSS）で。媒体の抜粋は入れない
- SNS：データセットの画面の「集計を CSV で」。外に出してよい集計（`PublicSummary`）だけで、投稿の本文・ID・ハンドルは入らない

## データの置き場所

既定はリポジトリ直下の `data/`（git 管理外）。別の場所（自分のノートのリポジトリなど）に置くなら `.env` に書きます。

```
RESEARCH_DESK_DATA=~/my-notes/research
RESEARCH_DESK_ENV_FILE=~/my-notes/.env   # 鍵を別の .env にまとめているとき（任意）
```

```
$RESEARCH_DESK_DATA/
  papers/      papers.json（本体）・papers.manual.json（手で足す論文）・library.json（コレクション・タグ・結び付けた PDF の場所）・dismissed.json・bibliography.md・network.json（つながりの図）など
  news/        articles.json・dismissed.json
  candidates/  posted.json（Discord に送った候補の記録）
  sns/         集めた SNS の投稿（data/）・消した投稿の記録（tombstones.jsonl）・分類の作業データ（coding/）
  config/      上の設定ファイル
```

`sns/` には第三者の投稿が入ります。既定の `data/` は git に入りませんが、`RESEARCH_DESK_DATA` を自分のノートのリポジトリなどに向けるときは、そちらの `.gitignore` に `sns/` を足してください（`bun run sns:check` が確かめる）。

## 鍵（`.env`）

| 変数 | 用途 | 無いとき |
| --- | --- | --- |
| `OPENALEX_API_KEY` | OpenAlex の専用枠 | 共有の無料枠で動く（使い切ると止まる） |
| `CLOUDFLARE_ACCOUNT_ID`・`CLOUDFLARE_API_TOKEN` | 要旨の和訳、候補の日本語紹介（既定のモデル `@cf/openai/gpt-oss-120b` は Cloudflare Workers AI で動く。トークンは「Workers AI」の権限で作る） | 和訳しない・原文の抜粋を送る |
| `OPENROUTER_API_KEY` | Jev（関連度判定の検証・SNS の分類）。和訳・紹介のモデルを OpenRouter のもの（`anthropic/…` など）にしたとき | Jev を使わない |
| `RESEARCH_CANDIDATES_WEBHOOK_URL` | 候補の送り先（Discord の Webhook） | 送信できない |
| `DISCORD_BOT_TOKEN` | 👍 を読む。Bot を送り先のチャンネルに入れ、「チャンネルを見る」「メッセージ履歴を読む」を許可する | 送信だけ行い、取り込みは飛ばす |
| `BLUESKY_HANDLE`・`BLUESKY_APP_PASSWORD` | Bluesky の投稿の検索を深く取る（[アプリパスワード](https://bsky.app/settings/app-passwords)を使い、本人のパスワードは入れない） | 認証なしの検索で 1 回 100 件まで |
| `X_BEARER_TOKEN` | X の投稿の検索・展開・ID での確かめ（有料。`sns.yaml` の `platforms.x.enabled: true` と両方そろったときだけ使う） | X は使わない |

## コマンド

| コマンド | 中身 |
| --- | --- |
| `bun run init` | 設定の雛形を `config/` に写す |
| `bun run demo:make` | 見本のデータ（`examples/demo/`、すべて架空）を作り直す。データの形を変えたら走らせる（テストが古い見本を見つける） |
| `bun run dev` / `bun run open` | 画面を起動する（`open` は起動してブラウザで開く） |
| `bun run papers:collect` | 論文を集め、検証し、`bibliography.md` を書き出す |
| `bun run papers:import <ファイル・DOI・arXiv ID>…` | 文献庫に入れる（RIS・BibTeX のファイル、DOI・arXiv ID。`-c <分類>`・`--collection <名前>`。RIS の KW・BibTeX の keywords はタグになる）。入れた論文は「採用」に入り、手で足した論文（`papers.manual.json`）として次の収集でも残る。画面の論文の「取り込む」でも同じ |
| `bun run papers:enrich` | 被引用数・掲載誌などを取り直す |
| `bun run papers:translate` | 要旨を和訳する（訳済みは飛ばす） |
| `bun run papers:validate` | 照合の検査とレポート |
| `bun run papers:network` | 「採用」「読了」の論文の引用・共著・所属を OpenAlex から引き、「つながり」の図（`/network`）のデータを作る（`candidates` の最後にも自動で走る。`--refresh` で取り置きを捨てて引き直す） |
| `bun run news:collect` / `news:rank` | ニュースを集める／点数だけ付け直す |
| `bun run candidates` | （Discord のとき）👍 の取り込み → 収集 → 候補を受信箱に入れるか Discord に送る → 手元の未処理を外す（週 1 回。`--dry-run`・`--force`・`--no-collect`・`--clear`）。画面の「仕事」の「候補を集めて届ける」と同じ |
| `bun run sns:keyword` / `sns:article <記事 ID>` / `sns:account <handle>` | SNS（Bluesky と、有効にしたときは X）の投稿を、キーワード・ニュース記事・アカウントを起点に集める |
| `bun run sns:track` | 採用したニュース記事の SNS での広がりを、初回と取り直しの回（既定は 7・28 日後）に集める（`track.enabled: true` のとき。`--dry-run`・`--force`・`--status`）。candidates が 👍 で採用した記事を積み、画面で採用した記事も拾う。毎日の `sns:maintain` からも動く |
| `bun run sns:analyze [ID]` | 分析して、内部用の `analysis.json` と外に出せる集計 `public-summary.json` を作る（`--all` ですべて。収集のあとにも自動で走る） |
| `bun run sns:datasets` / `sns:check` | 集めたデータセットの一覧／鍵とデータの置き場所の確かめ |
| `bun run sns:verify` / `sns:expire` / `sns:maintain` | 保存している投稿を ID で確かめて消えたものを消す／保持の期限を過ぎたものを消す／追跡とその両方（毎日） |
| `bun run sns:forget <サービス>:<投稿 ID>` | 削除の依頼。`<サービス>:account:<アカウント ID>` でアカウントごと。すべての写しから消し、二度と取り込まない |
| `bun run sns:migrate` | 古い形式（v1）の SNS のデータを今の形式に移す（`--apply` を付けるまで数えるだけ） |
| `bun run sns:classify <sample\|run\|report\|subset\|drafts\|list>` | コードブックで投稿を分類する。標本を取る → 画面（`/sns/label`）で人がラベルを付ける → Jev で分類（`run`）→ 人のラベルを正解に採点（`report`）。今のコードブックの定義・本文で付けたラベルだけを採点に使う |
| `bun run schedule:install` | `candidates` を毎週日曜 7:30、`sns:maintain` を毎日 6:45 に動かす（macOS の launchd。曜日は `-- --weekday 1` のように 0=日〜6=土 で変える。`schedule:uninstall` で外す）。画面の「仕事」に結果とログが出る。画面の中の予定と両方入れても、同じ仕事は同時に一つだけ動く |
| `bun run test` / `bun run typecheck` | テストと型チェック（CI は Linux と Windows） |

## 構成

| パス | 中身 |
| --- | --- |
| `packages/papers` | 論文の収集（OpenAlex・arXiv・PubMed・Crossref・Semantic Scholar）、関連度の判定、照合、優先度、和訳、書き出し |
| `packages/news` | ニュースの収集（Google ニュースの RSS 検索・媒体の RSS）、重複のまとめ、並び順の点数 |
| `packages/candidates` | Discord への送信と 👍 の取り込み |
| `packages/sns` | SNS の投稿の収集（Bluesky・X）、ニュースの追跡、削除の確かめ・削除の依頼・保持の期限、旧形式からの移行、分析、分類（標本・ラベル・Jev・採点） |
| `packages/jev` | 判断専用のモデル Jev の呼び出しと、人のラベルとの一致の指標（papers と sns が使う） |
| `packages/shared` | データと設定の置き場所、`.env` の読み込み |
| `app` | 画面（Next.js）。論文とニュースの一覧・詳細、状態の切り替え、メモ、カード画像、論文どうしのつながりの図（d3）、SNS の分析（`/sns`。外に出す画面は集計だけの「撮影用の表示」） |

収集の方針と設定の詳細は [docs/papers.md](./docs/papers.md)（関連度判定・査読論文の比率・Jev との比較・和訳）と [docs/news.md](./docs/news.md)（取得元・並び順の点数）。SNS は [docs/sns-design.md](./docs/sns-design.md)（設計と進め方。分析・画面・分類・ニュースの追跡は順に足していく）。画面だけで使えるようにする計画（Zotero のようなアプリ）は [docs/gui-design.md](./docs/gui-design.md)。どの分野でも使える文献庫（Zotero ＋ カスタマイズ）に広げる計画は [docs/library-design.md](./docs/library-design.md)。

## 外部サービスと注意

- **画面は自分の PC だけで使う前提**です。認証が無いので、`127.0.0.1`（自分の PC）でだけ待ち受ける
- **Discord**：送るのは論文・記事の題名・リンク・要旨や抜粋の一部と日本語の紹介。読むのは送ったメッセージに付いたリアクション（押した人の ID）だけで、手元には採用したかどうかだけを残す（`candidates/posted.json`）。自分だけが読むチャンネルで使い、Bot は自分で作ったものを使う。[Discord 開発者規約](https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service)に従う
- **Google ニュース**：RSS 検索は個人のフィードリーダー用途に限られる。集めた見出しを公開・再配布しない。共有のチャンネルに流さない。不要なら `news.yaml` の `google_news.enabled: false` で止められる
- **媒体の RSS**：見出し・リンク・媒体・日時・短い抜粋だけを保存し、本文は取得も保存もしない。各媒体の利用条件に従う
- **OpenAlex**：論文のメタデータは [CC0](https://openalex.org/about)。鍵（`OPENALEX_API_KEY`）が無いと共有の無料枠になる
- **arXiv**：Thank you to arXiv for use of its open access interoperability.（[arXiv API の案内](https://info.arxiv.org/help/api/index.html)）
- **Cloudflare Workers AI**：要旨の和訳と候補の紹介文で、題名と要旨を送る（既定のモデルのとき）。鍵が無ければ使わない
- **OpenRouter**：和訳・紹介のモデルを OpenRouter のものにしたときは、題名と要旨を送る。SNS の分類（`sns:classify run`）では、`classify.external_send` に入ったサービス（既定は Bluesky だけ）の投稿の本文を Jev に送り、送った日時・送り先・件数を `sns/coding/<コードブック>/sends.jsonl` に残す（投稿の ID は残さない）。鍵が無ければ使わない
- **Bluesky**：公開の投稿を検索・展開し、ID で確かめる。消された投稿・非公開になった投稿・停止したアカウントは、すべての写し（投稿・反応・分析・分類の作業データ）から消し、墓標（platform・ID・理由・日時だけ）を残して二度と取り込まない。投稿と反応は `retention_days`（既定 365 日）を過ぎたら消す。削除の依頼は `sns:forget` でいつでも処理できる。集めた投稿は自分の PC の中だけで使い、本文・ハンドル・個人単位の図を外に出さない。[Bluesky の Developer Guidelines](https://docs.bsky.app/docs/support/developer-guidelines) に従う
- **X**：既定で無効（有料）。有効にすると、公開の投稿を検索（投稿の日時が直近 7 日のものだけ）・展開し、ID で確かめる。消された投稿・非公開になった投稿は、毎日の `sns:maintain` で毎回確かめてすべての写しから消し、削除の依頼（`sns:forget`）にも 24 時間以内に対応できるようにする。保存は `retention_days`（既定 30 日）まで。本文を Jev などの外部に送らない（`classify.external_send` に入れられない）。[X Developer Agreement](https://docs.x.com/developer-terms/agreement)・[Developer Policy](https://docs.x.com/developer-terms/policy) に従う
- **YouTube**：この版ではまだ使えない（設定は既定で無効）。保存の期限と独自の指標づくりの条件の確認が済んでから移す

### X を使う

1. X の開発者ポータルで、検索（`search/recent`）と投稿の lookup が使えるプランのアプリを作り、Bearer Token を `.env` の `X_BEARER_TOKEN` に入れる
2. `sns.yaml` の `platforms.x.enabled` を `true` にし、`budget.max_requests_per_run`（1 回の実行で使う要求の数）を料金に合わせて決める
3. `bun run sns:check` で「X OK」と出ることを確かめ、`bun run sns:keyword -- --platforms x 語` で少し試す
4. 毎日の `sns:maintain` が動いていることを確かめる（X の削除の確かめは毎回行う。止まっていると削除への対応が遅れる）
5. やめるときは `enabled: false` にする。保存した X の投稿は `retention_days` で消える（すぐ消すなら `sns:forget`）
- このリポジトリの MIT ライセンスはコードだけに及ぶ。集めた論文・記事のデータは、それぞれの提供元の条件に従う

## ライセンス

[MIT](./LICENSE)

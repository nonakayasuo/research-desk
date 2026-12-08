# SNS の投稿の収集・分析：設計

[issue #2](https://github.com/nonakayasuo/research-desk/issues/2) の設計。読んだ論文の枠組み（誤情報の広がり方、エコーチェンバーなど）を、
**採用したニュース記事が SNS でどう広がり、どう受け止められたか**のデータで確かめられるようにする。

作者が別のところで使ってきた SNS 収集・分析の CLI（Bluesky・X・YouTube、約 3,300 行・テストあり）を `packages/sns` に移し、ニュースの「採用」とつなげる。
移植するだけでは足りないところ（削除と保持、追跡の状態、データ形式、分析の意味）は、この設計で作り直す。

> 2026-12-07 に Codex（gpt-6-astra）のレビューを 3 回受けて固めた版（第 1 版への 19 件、第 2 版への 8 件、第 3 版への 3 件の指摘を反映）。
> 規約の解釈は 2026-12-07 時点の公式資料による。実装の前と、サービスを有効にする前に、もう一度確かめる。

## 1. 決めたこと（要約）

| 論点 | 決定 |
| --- | --- |
| 対象のサービス | **最初は Bluesky だけ**を既定で有効にする。X は鍵を入れた人が明示して有効にする。**YouTube は移植するが既定で無効**（独自の指標づくりに規約上の条件があり、確認が済むまで分析と外部送信に使わない。§6） |
| 置き場所 | `packages/sns`（取得・保存・分析・分類）。`packages/jev` は **Jev の型・通信・一致の指標だけ**を持ち、papers と sns が使う |
| データ | `$RESEARCH_DESK_DATA/sns/`。形式に `schemaVersion: 2` を持ち、移植元の形式（v1）は読み込み専用の reader で読む |
| 削除 | 検索に出なくなったことを削除とみなさない。**ID で確かめて**消えていたら、すべての写し（分析・標本・ラベル・Jev の答え・レポート）から消す。削除の依頼は収集と別に 24 時間以内に処理できるようにする |
| 保持 | 投稿と反応のそれぞれに `firstFetchedAt`・`lastFetchedAt`・`expiresAt` を持つ。期限は**サービスごと**に決め、**そのレコード自体を取り直せたときだけ**延ばす（データセットを取り直しただけでは延ばさない） |
| ニュースとのつなぎ | candidates は採用した記事を**追跡待ちに積むだけ**。追跡は別のコマンド `sns:track` が自分の状態ファイルで行い、candidates の週 1 回の制限とは独立に再試行する。既定は切っておく |
| 追跡の成否 | 記事 × サービス × 回 ごとに `success / success_empty / partial / skipped / retryable_error / permanent_error` を残す |
| 外に出すもの | 内部のデータ（`analysis.json`・分類のレポート）とは別に、許可した項目だけの `PublicSummary` を作る。Discord・書き出し・サイト・撮影用の画面はこれだけを使う |
| 分析の単位 | **サービスごと・関係の種類ごと**。サービスをまたいで 1 つのネットワークにしない |
| 論文とのつなぎ | `frameworks` は**関連する論文への案内**。「論文の指標を再現できた」とは扱わない |
| 書き込み | `sns/` への書き込みは 1 つのロックで直列にし、保存の直前に墓標を確かめる。データが変わるたびに `dataRevision` を上げ、分析などの派生物は同じ版のときだけ使う |
| 進め方 | 6 つの PR。**削除・保持・定期の保守は、収集を入れる PR に一緒に入れる**（§10） |

## 2. 構成

```
packages/
  jev/            Jev の API の型・通信（client）と、人のラベルとの一致の指標（metrics）だけ。
                  .env は読まない（呼び出し側が shared で読む）。問い・入力・保存先は各 package に残す
  sns/
    src/
      adapters/   bluesky.ts・x.ts・youtube.ts。search・expand に加え、ID で確かめる lookup を持つ
                  （PR 2 で移したのは bluesky.ts だけ。x.ts・youtube.ts は、それぞれを有効にする PR で lookup とともに移す）
      plan.ts     キーワード・記事・アカウントから、サービスごとの検索条件を作る
      collect.ts  検索 → 展開 → 保存。分析は呼ばない（分析が無くても収集は動く）
      store/      形式 v2 の読み書き、v1 からの移行（sns:migrate）、排他（ロック）、パスの検証、dataRevision
      lifecycle/  verify（ID で確かめる）・forget（削除の依頼）・expire（期限）・墓標（tombstones）
      track/      追跡待ち・回・状態（sns:track）
      analysis/   trends・diffusion・network（graphology、サーバー側だけ）・metrics（指標の登録表）
      public/     PublicSummary を作る
      classify/   codebook・sample・run・report・store
      cli.ts
app/app/sns/      一覧と分析（/sns）、撮影用の表示、ラベル付け（/sns/label）
app/app/graph/    d3 の描画の土台（力学レイアウト・ズーム・ツールチップ）。論文の「つながり」と SNS が使い、意味づけはそれぞれに置く
```

- `packages/shared` の `dataPath`・`configPath`・`loadEnv`・`writeFileAtomic` を使う。移植元の `paths.ts`・`env.ts` は持ち込まない
- ニュースは `@research-desk/news` の型と読み込みを使う（§7）
- 依存：`graphology`・`graphology-communities-louvain`・`graphology-metrics`（MIT）。Next.js の画面には持ち込まず、サーバー側（CLI と Server Component）に閉じる（`serverExternalPackages`。クライアントのコンポーネントは型だけを import する）
- 画面は `packages/sns/src/view.ts` だけを読む。v1 のデータセットは、移すまでのあいだ v2 の形に読み替えてその場で分析する（書き込まない）。v1 は古い道具が管理しているので、画面では隔離にしない（墓標は効かせる）
- 撮影用の表示（`/sns/capture/<鍵>`）は `PublicSummary` だけを受け取る。URL にデータセットの ID（アカウント起点なら `@handle` を含む）を出さないよう、ID のハッシュを鍵にする
- 新しい package を足すときは、exports・workspace の依存・lockfile・tsconfig・テストの preload・ルートの `test`・`typecheck` を一緒に更新する

## 3. データ

```
$RESEARCH_DESK_DATA/
  config/
    sns.yaml
    codebooks/<id>.yaml          分類の定義
  sns/
    data/<データセット ID>/
      meta.json                  schemaVersion・検索条件・実行の履歴（runs）
      posts.jsonl                投稿（1 行 1 件）
      engagements.jsonl          リポストした人など、投稿を作らない反応
      analysis.json              分析の結果（内部用。第三者の本文・ID・ハンドルを含む）
      public-summary.json        外に出してよい集計だけ（§8）
    track.json                   追跡待ちと回の状態（§7）
    tombstones.jsonl             消した投稿・アカウントの記録（platform・ID・理由・日時だけ。本文は持たない）
    coding/<codebook>/           標本・人のラベル・Jev の答え・レポート
```

### 形式 v2

- **投稿**：`platform`・`id`・本文などに加えて
  - `origins: ("search" | "expand")[]`（検索と展開の両方で拾えば両方。推移は `search` を含むものだけで数える。移植元は後から拾った展開分が検索分を上書きしていた）
  - `observations: { runId, method: "search" | "expand" | "lookup", at }[]`（いつ・どう見たか）
  - `firstFetchedAt`・`lastFetchedAt`・`expiresAt`（§5）
  - `textHash`（本文のハッシュ。分類が古い本文に対するものかを見分ける。§9）
- **反応（engagements）**にも `firstFetchedAt`・`lastFetchedAt`・`expiresAt` を持つ。反応は個別に確かめられない（リポストの取り消しを ID で問い合わせられない）ので、次の展開で同じ反応が見えたときだけ延ばし、見えなければ期限で消える
- **meta.json**：`runs[]` に実行ごとの `requested`（求めた期間）・`effective`（実際に取れた期間）・`coverageGap`・`pageLimitHit`・サービスごとの状態（§7）・`runCounts`（その回に取った件数）。一覧の件数は保存されている一意の件数から数え直す（移植元は今回取った件数で上書きしていた）
- **ID**：記事は `article-<ニュースの記事 ID>`（既存の値をそのまま使い、URL から作り直さない）。キーワードとアカウントは `kw-<読める slug>-<検索条件のハッシュ 8 桁>-<日付>` にする（slug だけだと別の語が同じ ID になりうる）。v1 の ID はそのまま読める
- **v1 からの移行（`sns:migrate`、1 回だけ・書き込む）**：v1 の `collectedAt` はデータセット全体で 1 つしか無く、投稿ごとの取得日時は分からない。そこで投稿・反応は `lastFetchedAt: null`・`expiresAt: null` の **隔離** 状態で v2 に書き換える。隔離されたレコードは分析・外部送信・`PublicSummary` に使わない。隔離を解く条件は、そのレコード自体を取り直せたとき（§5 と同じ）。投稿は `sns:verify` の lookup か検索・展開で、反応は次の展開で同じ反応が見えたとき。移行から 30 日以内に解けなかったものは消す
  - v1 の標本・人のラベル・Jev の答えも v2 の管理（墓標・期限）に取り込む。標本は v1 に残っている本文から `textHash` を付け、ラベルと答えをその本文に結びつける。v1 のラベルにはコードブックの版も前処理の記録も無いので、**「来歴不明」（`provenance: "v1-unknown"`）として採点から外し**、付け直しの対象に出す。Jev の答えは問いのハッシュ（`questionsHash`）を付けたまま移し、分類の PR で今のコードブックと一致するものだけを使う。送った本文が分からない答えは移さない
- **安全**：データセット ID と解決したパスを検証し、`$RESEARCH_DESK_DATA/sns` の外を読み書きしない
- **書き込みの直列化**：`sns/` の下への書き込み（収集・更新・削除・期限・分類・追跡）は、`sns/.lock` 1 つで直列にする（個人の道具なので並列の速さより安全を取る）。Jev のように時間のかかる処理は、ロックの外で問い合わせ、**保存の直前にロックを取り、墓標と入力の版を確かめてから**書く（問い合わせ中に消された投稿の答えは捨てる）
- **`dataRevision`**：データセットごとに、投稿・反応が変わるたび（収集・更新・削除・期限）に 1 上げる。`analysis.json`・`public-summary.json` はどの版から作ったかを持ち、版が合わなければ使わずに作り直す
- **git に入れない**：既定の `data/` はこのリポジトリの `.gitignore` 済み。`RESEARCH_DESK_DATA` を別のリポジトリに向けるなら、そちらの `.gitignore` に `sns/` を足す（README に書き、`sns:check` で警告する）

## 4. 設定（`config/sns.yaml`）

```yaml
platforms:
  bluesky:
    enabled: true
    service: https://bsky.social
    public_api: https://public.api.bsky.app
    search_api: https://api.bsky.app
    retention_days: 365            # 保存してよい日数。過ぎたレコードは消す（§5）
  x:
    enabled: false                 # 有料。X_BEARER_TOKEN を入れ、ここを true にしたときだけ使う
    api: https://api.x.com/2
    retention_days: 30
    budget: { max_requests_per_run: 50 }
  youtube:
    enabled: false                 # §6 の確認が済むまで無効
    api: https://www.googleapis.com/youtube/v3
    budget: { search_calls_per_day: 20, units_per_day: 2000 }   # 既定の割当（search.list 100 回／その他 1 万ユニット）より小さく取る

defaults: { lang: ja, days: 7, limit: 300, expand_top: 20, expand_limit: 100 }
keywords: [気候変動, 脱炭素]

track:
  enabled: false                   # 採用したニュースを追うか
  max_new_per_run: 5               # 1 回に新しく追い始める記事の数
  recheck_after_days: [7, 28]      # 初回の追跡が成功した日から何日後に取り直すか

classify:
  external_send: [bluesky]         # 本文を Jev（OpenRouter 経由）に送ってよいサービス。X と YouTube は入れない

frameworks:                        # 指標の横に出す関連論文（案内。再現の主張ではない）
  - id: echo-chamber
    label: エコーチェンバー
    metric: network.modularity                      # 指標の登録表にある名前だけ書ける
    papers: ["10.1073/pnas.1517441113"]
  - id: virality
    label: 構造的バイラリティ
    metric: diffusion.largestCascade.structuralVirality
    papers: []
```

- 設定の雛形は `examples/config/sns.yaml` と `examples/config/codebooks/example.yaml`（テーマに依らない例）。`bun run init` をフォルダごと（既存は上書きしない）写すように直す
- 作者のテーマのコードブックは、作者のノートのリポジトリの `config/codebooks/` に置く

## 5. 削除と保持

### 消されたことの確かめ方

- **検索に出なくなったことは削除とみなさない**（期間・件数の上限・並び順・通信の失敗で見えなくなるだけのことがある）
- `sns:verify` が、保存している投稿を **ID で問い合わせる**。1 回にまとめる件数はアダプタごと（Bluesky の `getPosts` は 25 件、X の投稿の lookup は 100 件）。**要求そのものが失敗したら、どの投稿も消さない**
  - 見つからない・非公開・アカウント停止 → `deleted`
  - 通信の失敗・429・5xx → `unknown`（消さない。次回に回す）
- 1 回の確かめで 10 件以上がすべて見つからないときは、API の異常（向け先の誤りなど）とみて消さない
- `deleted` は `tombstones.jsonl` に書き、**すべての写し**から消す：`posts.jsonl`・`engagements.jsonl`・`analysis.json`（作り直す）・`public-summary.json`・標本・人のラベル・下書き・Jev の答え・レポート
- 墓標は「何を消したか」の記録で、次の収集で同じ投稿を取り込まないためにも使う

### 削除の依頼

- `sns:forget <platform>:<投稿 ID>` と `sns:forget <platform>:account:<アカウント ID>`。収集と別に、いつでも実行できる（X は書面の削除依頼に 24 時間以内の対応を求めている）
- 消し方は `deleted` と同じ（すべての写しから消し、墓標を残す）
- 24 時間以内の対応のため、**移す前の v1 のデータセットと分類のデータからも**、形式を変えずに消す（古い道具と同時に書かない、の唯一の例外）

### 保持の期限

- 投稿・反応ごとに `expiresAt = lastFetchedAt + サービスの retention_days`。**そのレコード自体を取り直せた（検索・展開・lookup で正常に返ってきた）ときだけ** `lastFetchedAt` と期限を更新する。同じデータセットにある他のレコードは延ばさない
- `sns:expire`（`sns:track` と `sns:verify` の最後にも走る）は、期限切れのレコードを**削除と同じ範囲**（投稿・反応・分析・標本・ラベル・下書き・Jev の答え・レポート）から消す
- 分析と `PublicSummary` は、いま残っているデータからだけ作り直す。**期限切れや削除で消えた分の集計を保ちつづける仕組みは持たない**（消えた元のデータから作り直せず、取り直したときに二重に数える恐れがあるため）。過去の時点の集計が要るときは、そのときの `public-summary.json` を日付つきで書き出して残す（匿名の集計なので残してよい。ただし作り直しの元にはしない）
- 追跡をやめても、自動追跡を切っても、期限の処理は続く

### 定期実行

- `sns:maintain` = `verify`（X は毎回、Bluesky は週 1 回）→ `expire`。launchd で毎日 1 回（`schedule:install` に足す。SNS のデータが無ければ何もしない）。**収集を入れる PR 2 から動かす**

## 6. サービスごとの扱い

| | Bluesky | X | YouTube |
| --- | --- | --- | --- |
| 既定 | 有効 | 無効（有料・明示して有効にする） | **無効** |
| 検索で遡れる範囲 | 制限なし（あとから遡って集められる） | **投稿の日時が直近 7 日**のものだけ | 制限なし |
| 削除の確かめ | ID で lookup（週 1 回） | ID で lookup（毎回）・依頼は 24 時間以内 | — |
| 保持 | 365 日（設定） | 30 日（設定） | 公開データも 30 日以内に更新か削除が必要 |
| 分析 | 可 | 可 | **保留**（独自の指標づくりに条件がある） |
| Jev への送信 | `external_send` に入れたときだけ | 送らない | 送らない |

- **X の 7 日**は記事の古さではなく、**SNS の投稿の日時**にかかる。1 か月前の記事でも、直近 7 日の言及は取れる。検索は「求めた期間」と「取れる期間」の重なりで行い、取れなかった部分を `coverageGap` に残す。古い記事の X を省くのは費用のための運用の選択として記録する
- **YouTube**：API キーで取る公開データにも 30 日の更新か削除の条件があり、加えて独自の指標（派生指標）を作ることに条件がある（[Developer Policies](https://developers.google.com/youtube/terms/developer-policies)、[Derived metrics](https://developers.google.com/youtube/terms/derived-metrics-policy)）。確認が済むまで `enabled: false` とし、有効にしても分析と外部送信は別に許可するまで行わない
- 各サービスの規約は README の「外部サービスと注意」に書く（Bluesky・[X Developer Agreement](https://docs.x.com/developer-terms/agreement)・[X Developer Policy](https://docs.x.com/developer-terms/policy)・YouTube API Services）

## 7. ニュースとのつなぎ（`sns:track`）

### 流れ

1. **積む**：candidates が 👍 で記事を「採用」に入れたとき、`track.json` に `{ articleId, adoptedAt }` を積む（candidates の他の処理が失敗しても、積むところまでは行う）。画面で手で「採用」にした記事は、`sns:track` が `articles.json` の `status === "queued" || "reviewed"` から拾って積む
2. **追う**：`sns:track` は candidates と**別に**動く（自分の `lastRun` を持ち、candidates の「今週は送り済み」で止まらない）。launchd の `sns:maintain` と同じ毎日 1 回の起動で、やることがあるときだけ動く
3. **選ぶ順**：期限を過ぎた取り直し（古い順）を先に、そのあと新しく追い始める記事を `max_new_per_run` まで
4. **対象のサービス**は、積んだ時点で有効だったサービスに固定する（あとで有効にしたサービスは、次に積む記事から）。無効のサービスは対象外で、待たない
5. **回**：サービスごとに、初回（`round: 0`）と、**そのサービスの初回が `success` か `success_empty` になった日**から `recheck_after_days` 日後の回。初回が `permanent_error` なら、そのサービスの後の回は作らない
6. **終わり**：対象のサービスすべてで、すべての回が `success`・`success_empty`・`permanent_error` のどれかになったら追跡を終える（保持と削除の処理は続く）。鍵が無くて `skipped` のまま 14 日たった回は `permanent_error`（理由：鍵が無い）にして終える

### 状態

| 状態 | 意味 | 次の扱い |
| --- | --- | --- |
| `success` | 取れた | その回は終わり |
| `success_empty` | 正しく検索でき、該当が無かった | その回は終わり |
| `partial` | 検索はできたが、展開の一部が失敗 | 失敗した展開だけ次回にやり直す |
| `skipped` | 鍵が無い・予算切れ | 理由を残す。予算切れは次回にやり直す。鍵が無いまま 14 日で `permanent_error` |
| `retryable_error` | 通信の失敗・429・5xx・割当超過 | 次回にやり直す（成功日時は更新しない） |
| `permanent_error` | 4xx（割当超過を除く）、検索の材料が無い | やり直さない。理由を残す |

- HTTP の状態だけでなく、API が返すエラーの理由でも分ける（YouTube の 403 はコメント無効と割当超過の両方がある）
- 全部の記事が失敗したときだけ失敗で終える。対象が無い・設定で全部飛ばした、は成功として別に報告する
- `--dry-run`：外部に問い合わせず、選ぶ記事と検索条件だけ出す。`--force`：終わった回はやり直さない（失敗した回だけ今すぐやり直す）

### 実装で決めたこと（PR 6）

- 待ち行列は `sns/track.json`。記事ごとに、積んだ時点で有効だったサービスと、サービスごとの回（`round`・期限・状態・試した回数・理由）を持つ
- 追跡は `sns:maintain`（毎日 6:45 の launchd）の最初に動く（`track.enabled` のとき）。追跡が失敗しても、保守（削除の確かめ・期限）は続ける。`sns:track` を手で動かしてもよい
- やり直し（`retryable_error`・予算切れの `skipped`・`partial`）は 20 時間後から。毎日の起動が少し早く始まっても次の日に拾える。取り直しの回の期限は、初回を始めた時刻から数えて 1 時間早める
- `partial`（展開の一部の失敗）は、失敗した展開だけでなく**回ごとやり直す**（検索も取り直す。保存は同じ投稿をまとめるので重ならない）。3 回やっても残れば、取れた分で `success`（理由つき）にして終える
- 鍵が無い（アダプタが使えない）か、予算切れかは、収集の前にアダプタの `available()` で分ける。使えないサービスは収集を呼ばずに `skipped`（14 日で `permanent_error`）、収集の中で要求の上限に当たったら予算切れの `skipped`
- X の要求の上限（`max_requests_per_run`）は、1 回の起動の中で追跡と保守を合わせて数える
- X の記事の検索は Bluesky と同じ条件（URL・ドメイン＋語・語）で、投稿の日時が直近 7 日の分だけ。求めた期間がすべて 7 日より前なら `permanent_error`
- `frameworks` は、データセットの画面の「指標の一覧」の下に「関連する論文」として出す（値と DOI のリンク。再現の主張ではないと書く）。設定の誤りで画面が開けなくならないよう、読めないときは理由だけ出す

### 検索条件（`articlePlan`）

- 入力は `NewsArticle` から必要な項目だけを取った型。記事は `@research-desk/news/store` で読む
- **元記事の URL があるか**は `googleUrl === null || url !== googleUrl` で決める（記事の統合のあとは `googleUrl` が残ったまま `url` が元記事に置き換わるため）
- サービスごとに `matchStrategy: url | domain_terms | terms` を残す。`domain_terms`・`terms` で集めた投稿は、画面で「関連する可能性のある投稿」と表示する
- `publishedAt` が無い・おかしい、見出しから検索語が取れない → `permanent_error`（理由つき）

## 8. 外に出すもの・出さないもの

| | 中身 | 使うところ |
| --- | --- | --- |
| 内部用（`analysis.json`・分類のレポート・標本） | 本文・ID・ハンドル・リンクを含む | 手元の画面（127.0.0.1）だけ |
| `PublicSummary` | データセットの種類・期間・件数（サービス別）、指標の値、日別件数、上位の語（5 件以上の投稿に出た語だけ）、ハッシュタグ・ドメインの件数 | Discord・CSV・サイト・スライド・撮影用の画面 |

- `PublicSummary` に入れないもの：本文、投稿・アカウントの ID、ハンドル、プロフィール、投稿へのリンク、個人ごとの順位、アカウント起点のデータセットの名前（`@handle` を含むため）
- **名前を消しただけの個人単位のネットワーク図は公開しない**。外に出す図は集計（件数の推移、指標の分布）にする
- 撮影用の画面は `PublicSummary` だけを読む（内部のデータを画面に渡したうえで隠す、はしない）
- Jev（OpenRouter と、その先のモデル提供者）に送るのは**外部への提供**として扱う：`classify.external_send` に入ったサービスの本文だけを送り、送った先・項目・日時を記録する。分類するのは**投稿の表現**で、投稿者の属性（政治的な立場など）をアカウントごとに推し量って蓄えることには使わない

## 9. 分析・分類

### 分析

- **サービスごと・関係の種類（リポスト・引用・返信）ごと**に計算する。サービスをまたぐ辺は無いので、1 つのネットワークにまとめない
- 観測の限界を指標の横に必ず出す：検索の上限に当たったか、展開した起点の数、`coverageGap`
- **観測していないことと 0 件を分ける**：アダプタは結果と一緒に、打ち切った理由（上限・ページの上限・失敗）と、取れなかった期間を返す。日別件数は、観測した日の該当なしを `0`、観測していない日を `null` にする（移植元は欠けた日を 0 で埋めていた）。`PublicSummary` にも観測した期間と制限を入れる
  - 新しい順の検索を上限で打ち切ったときは、いちばん古い投稿より前を「観測していない」とする（取れた期間を縮める）
  - v1 から移したデータは打ち切りの記録が無いので、「検索で当たったいちばん古い投稿 〜 v1 の取得日時」を観測した期間とみる
- **指標の登録表**（`analysis/metrics.ts`）に、名前・型・意味・注意書きを持つ。`frameworks.metric` は登録表にある名前だけを受け付ける
  - `network.modularity`：観測した反応のグラフの分かれ方。**エコーチェンバーの判定値ではない**
  - `diffusion.largestCascade.structuralVirality`：観測した最大の返信・引用の木の値。実際の再共有の経路とは違う
- カスケードの投稿 ID はサービスで名前空間を分ける（`bluesky:<id>`）

### 分類

- Jev の答えの取り置きのキーは「モデル・送る問い・**送る本文のハッシュ**・前処理の版」（移植元はモデル・問い・投稿 ID だけで、本文の変更に気づかなかった）
- 標本・人のラベル・下書き・Jev の答えのすべてに、そのとき見た本文の `textHash` を持つ。投稿の本文が変わったら（再取得で `textHash` が変わったら）標本の本文を新しくし、**古い本文に対するラベルと答えは採点から外して**、付け直し・問い直しの対象に出す（移植元は標本を作ったあと本文を更新しなかった）
- 人のラベル・下書き・採点に、**コードブックの版と定義のハッシュ**（`if_no` など採点の規則を含む）を残す。定義が変わった問いのラベルは付け直しの対象として出し、版の違うラベルを黙って混ぜない
- 人と Jev に**同じ前処理の本文**を見せる（移植元は Jev だけ 2,000 字で切っていた）。切るなら両方で切り、レポートに書く
- ラベル付けの画面は、コードブックが定める判断材料（本文だけ）を出す。ハンドル・反応数は出さない。閲覧用の画面とは分ける
- 下書きは**実際に見せたときだけ**「承認／修正」を記録する（移植元は下書きを見せない回でも比べて記録していた）。下書きの版と作り手も残す。独立に付け直す標本では、下書きを既定で出さない
- 実装で決めたこと（PR 5）
  - 定義のハッシュは問いごとに持つ（`questionHashes`）。問い文・選択肢と定義・自分の `if_no` に加え、ほかの問いの `if_no` でその問いに自動で入る答えも含める。定義の変わった問いだけが付け直しになり、変わっていない問いのラベルは使い続ける
  - 下書きを出すのは「下書きを出す画面で、このコーダーがまだ一度もラベルを付けていない投稿」だけ。画面とサーバー（保存のときの記録）で同じ決まり（`classify/logic.ts` の `draftShown`）を使い、記録は画面の申告ではなくサーバーが決める
  - ラベル付けの画面には、前処理をした本文と定義だけを渡す。投稿のキー（Bluesky では投稿者の ID を含む）もハッシュにして渡す。下書きは出す投稿の分だけを渡す
  - v1 から移したラベル（版が分からない）は採点に使わない。`report --include-v1` を付けたときだけ、本文が同じものを使い、レポートにその旨を書く
  - v1 から移した Jev の答えは、問いのハッシュと本文が同じなら使い直す（v1 も本文の先頭 2,000 字を送っていたので、前処理が同じ）
  - 下書きは `sns:classify drafts <コードブック> <JSON> --by <作り手>` で取り込む。今の本文と定義のハッシュを付けて保存し、どちらかが変わったら出さない
  - コードブックは `config/codebooks/<id>.yaml`（研究テーマ固有の問いはデータの側に置く）
  - 画面は、出したときの条件（本文・前処理・問いの定義・見せた下書き）を 1 つの値（`labelBasis`）にして持ち、保存のときに返す。サーバーは今の条件と比べ、違えば保存しない（開いたあとで本文・定義が変わった、下書きが入った）。見せた下書きの答えはラベルの `draftUse` に残し、「下書きから直した割合」はそれと比べる
  - `if_no` で答えを入れる問いの定義が変わったら、入れられる側の問いも付け直しになる（元の問いの定義をまるごとハッシュに含める）
  - Jev に送るのは、今も v2 のデータセットにあり、隔離中・期限切れ・削除済みでない投稿だけ。送る直前にも墓標と標本を確かめ、保存の前にもう一度確かめる
  - 標本・レポート・サブセットは、読み込みから書き出しまでロックの中で行う（ロック待ちのあいだの削除の依頼を取りこぼさない）
  - 後回しにしたこと：Jev の取り置きのキーは本文全体のハッシュを使う（2,000 字より後ろだけが変わっても問い直す。答えが変わらないので害は費用だけ）

## 10. 進め方（PR）

| # | 中身 | 終わりの条件 |
| --- | --- | --- |
| 1 | `packages/jev`（型・通信・一致の指標だけ）を切り出し、papers が使う | papers の既定のモデル・要求・ハッシュ・取り置きの形式が変わらない（既存のテストが通る） |
| 2 | `packages/sns`：型・設定・形式 v2・**`sns:migrate`**（v1 の標本・ラベル・Jev の答えも取り込む）・ロック・`dataRevision`・パスの検証・**verify / forget / expire / 墓標**・**`sns:maintain` とその定期実行**（新しい方でデータを集めた人は、この PR から保守が動く）・収集の CLI（`sns:check`・`keyword`・`article`・`account`・`datasets`）。Bluesky だけ有効。`init` をフォルダごと写すよう直す。README に規約 | テストは合成データと同梱の fixture だけで通る。移行したデータで、削除が標本・ラベルまで届き、復元しても墓標が効く |
| 3 | 分析（サービス別・観測の限界・指標の登録表）と `PublicSummary` | 空のグラフ・重複した反応・入力の順の違いでも結果が変わらない |
| 4 | 画面：`app/app/graph` に d3 の土台を切り出す、`/sns`、撮影用の表示、ニュースの詳細からのリンク | v1 と v2 のデータセットが両方見られる |
| 5 | 分類（版と定義のハッシュ・本文のハッシュ・盲検・外部送信の設定・レポート）と `/sns/label` | 版の違うラベルが混ざらない。下書きを見せない回に承認が記録されない |
| 6 | `sns:track`（追跡待ち・回・状態・予算）、candidates から積む、`frameworks`、X のアダプタ（lookup つき）と有効にする手順 | candidates が止まっても追跡が再試行される。既定の設定（Bluesky だけ）で追跡が終わる |

### 作者の手元の移行

- PR 2〜5 のあいだ、新しい方は fixture と、作者のデータの**写し**だけで確かめる。作者の実データは古い方が引き続き扱う（古い画面は v1 しか読めないため、途中で移すと分析と分類が止まる）
- PR 5 が入ったら、**古い方の書き込みをすべて止めてから** `sns:migrate` を 1 回だけ実行し、以後は新しい方だけが書く。移行を確かめてから（件数・削除の伝播・墓標・画面）、新しい方で実データの収集を始め、`sns:maintain` の定期実行を入れる
- 古いコードと画面は、移行を確かめ、戻し方を書いてから消す
- 既存の 7 データセットは `sns:migrate` で v2 にする（隔離から始まり、`sns:verify` で取り直せたものから使える）

## 11. 決めていないこと

- YouTube を使うか（派生指標の条件の確認次第）。決まるまで無効
- X の料金プラン。鍵が無ければ無効のままで、決めなくても進められる
- 初動を見るか：採用は送ってから 1 週間後なので、記事が出た直後の広がりは見られない。Bluesky は遡って集められるので当面はこれで足りるとみる。足りなければ「Discord に送った時点で Bluesky だけ軽く観測しておく」を足す
- `recheck_after_days` の値、感情分析、図の細かな表現

# ニュースの収集（packages/news）

見出し・リンク・媒体・日時・短いスニペットだけを保存し、本文は取得も保存もしない。Google ニュースの RSS は個人のフィードリーダー用途に限られるので、集めたものを公開・再配布しない。

## 取得元（`config/news.yaml`）

- **queries** — Google ニュースの検索語（日本語・英語）。`when:<since_days>d` を付けて新しい記事に絞る
- **outlets** — 媒体の RSS（NHK・The Japan Times・Nikkei Asia・Japan Today・Carbon Brief・Inside Climate News・Grist・Climate Home News）。
  総合媒体は `keyword_filter: true` で `outlet_keywords` に当たる記事だけ残す
- **limits** — 遡る日数・1検索／1フィードあたりの上限

Google ニュースの記事リンクは Google の中継 URL で、元記事の URL は取れない。同じ記事が専門媒体の RSS からも取れたときは
「媒体ドメイン＋見出し」で1件にまとめ、元の URL を採る。

## 並び順の点数（`ranking`）

研究の関心に近い記事ほど上に出す。内訳（`scoreReasons`）を保存し、画面に「なぜこの位置か」として出す。

| 加点・減点 | 中身 |
| --- | --- |
| テーマ | 見出しとスニペットに語が含まれるテーマの重みを1回ずつ足す（気候変動 / 情報環境 / 受け止め・心理 / 研究に基づく / 解説） |
| 媒体 | 主要紙・専門媒体は加点、プレスリリースのサイトは減点 |
| 新しさ | 3日以内・7日以内で加点 |
| 採用した記事に近い | 採用・読了にした記事の見出しに2件以上出てくる語を学び、その語を含む未処理の記事に加点（最大 +3） |

基準にした例は日経「気候変動の悲劇に『心が追いつかない』のはなぜ 脳に共感の壁か」（受け止め・心理＋研究に基づく解説）。
web は点数を保存値ではなく毎回計算し直すので、採用・却下するとすぐ並びに効く。

## 実装・テスト

- `src/sources/` — Google ニュース・媒体 RSS の取得（20秒で打ち切る）
- `src/rss.ts` — RSS 2.0 / Atom / RDF のパーサ（news-lingua の `src/lib/media/rss.ts` を移植し、Google ニュースの `<source>` に対応）
- `src/store.ts` — 重複の統合と、状態・メモの書き戻し（`packages/papers` の `updatePaper` と同じ意味）
- `src/rank.ts` — 並び順の点数

```bash
bun test src
```

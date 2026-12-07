// ニュースの並び順の点数。研究の関心（情報環境の中で気候変動がどう伝わり、どう受け止められるか）に
// 近い記事ほど上に出す。点数は内訳（scoreReasons）と一緒に持ち、画面で「なぜ上にあるか」を見せる。
// 重みは config.yaml の ranking で調整する。

import type { NewsArticle, RankingConfig, ScoreReason } from "./types.js";

const DAY = 24 * 60 * 60 * 1000;

const SEGMENTER = {
  ja: new Intl.Segmenter("ja", { granularity: "word" }),
  en: new Intl.Segmenter("en", { granularity: "word" }),
};

const EN_WEAK = new Set("the a an of to in on for and or with is are by at as from how why what new says said".split(" "));

/** 見出しから学習に使う語を取り出す。ひらがなだけの語・1文字・数字は活用の断片や助詞になりやすいので除く */
function titleTerms(title: string, lang: "ja" | "en"): string[] {
  const out = new Set<string>();
  for (const seg of SEGMENTER[lang].segment(title)) {
    const w = seg.segment.trim().toLowerCase();
    if (!seg.isWordLike || w.length < 2 || /^\d+$/.test(w)) continue;
    if (/^[぀-ゟ]+$/.test(w) || EN_WEAK.has(w)) continue;
    out.add(w);
  }
  return [...out];
}

/**
 * 語が含まれるか。英字の語は単語の境界で見る（"media" が "immediately" に当たらないように）。
 * 日本語は語の区切りが無いので部分一致で見る
 */
export function containsTerm(hay: string, term: string): boolean {
  const t = term.toLowerCase();
  if (!/^[\x20-\x7e]+$/.test(t)) return hay.includes(t);
  const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`).test(hay);
}

/** 採用（queued）・読了（reviewed）にした記事の見出しに、min_articles 件以上出てくる語 */
export function learnedTerms(articles: NewsArticle[], cfg: RankingConfig["learn_from_adopted"]): string[] {
  const df = new Map<string, number>();
  for (const a of articles) {
    if (a.status !== "queued" && a.status !== "reviewed") continue;
    for (const t of titleTerms(a.title, a.lang)) df.set(t, (df.get(t) ?? 0) + 1);
  }
  return [...df.entries()]
    .filter(([, n]) => n >= cfg.min_articles)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30)
    .map(([t]) => t);
}

export function scoreArticle(
  a: NewsArticle,
  cfg: RankingConfig,
  learned: string[],
  now = Date.now(),
): { priorityScore: number; scoreReasons: ScoreReason[] } {
  const hay = `${a.title}\n${a.snippet}`.toLowerCase();
  const reasons: ScoreReason[] = [];

  const matched = new Set<string>();
  for (const theme of cfg.themes) {
    if (theme.terms.some((term) => containsTerm(hay, term))) {
      reasons.push({ label: theme.label, points: theme.weight });
      matched.add(theme.label);
    }
  }
  // 気候変動そのものより「気候変動がどう伝わり、どう受け止められるか」を上に出すための組み合わせ加点
  for (const combo of cfg.combos ?? []) {
    if (combo.all.every((l) => matched.has(l)) && combo.any.some((l) => matched.has(l))) {
      reasons.push({ label: combo.label, points: combo.weight });
    }
  }

  const source = (a.sourceName ?? "").toLowerCase();
  if (cfg.sources.boost.names.some((n) => source.includes(n.toLowerCase()))) {
    reasons.push({ label: "主要な媒体", points: cfg.sources.boost.weight });
  }
  if (cfg.sources.penalty.names.some((n) => source.includes(n.toLowerCase()))) {
    reasons.push({ label: "プレスリリース", points: cfg.sources.penalty.weight });
  }

  const published = a.publishedAt ? Date.parse(a.publishedAt) : Number.NaN;
  if (!Number.isNaN(published)) {
    const days = (now - published) / DAY;
    if (days <= 3) reasons.push({ label: "新しい", points: cfg.recency.within_3_days });
    else if (days <= 7) reasons.push({ label: "今週", points: cfg.recency.within_7_days });
  }

  // 採用した記事に近いか。採用・読了にした記事そのものは、自分の語で自分を押し上げないよう対象外
  if (a.status !== "queued" && a.status !== "reviewed") {
    const hits = learned.filter((t) => hay.includes(t));
    if (hits.length) {
      reasons.push({
        label: `採用した記事に近い（${hits.slice(0, 3).join("・")}）`,
        points: Math.min(cfg.learn_from_adopted.max, hits.length * cfg.learn_from_adopted.per_term),
      });
    }
  }

  return { priorityScore: reasons.reduce((sum, r) => sum + r.points, 0), scoreReasons: reasons };
}

/** 全記事に点数を付け直す。ranking の設定が無ければそのまま返す */
export function rankArticles(articles: NewsArticle[], cfg: RankingConfig | undefined, now = Date.now()): NewsArticle[] {
  if (!cfg) return articles;
  const learned = learnedTerms(articles, cfg.learn_from_adopted);
  return articles.map((a) => ({ ...a, ...scoreArticle(a, cfg, learned, now) }));
}

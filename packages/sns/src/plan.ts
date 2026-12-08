// 収集の計画：キーワード・記事・アカウントから、サービスごとの検索条件を作る（§7 の articlePlan）。

import { createHash } from "node:crypto";
import type { NewsArticle } from "@research-desk/news/types";
import type { SearchQuery } from "./adapters/types.js";
import type { SnsConfig } from "./config.js";
import type { DatasetKind, MatchStrategy, Platform } from "./types.js";

export type PlannedQuery = { query: SearchQuery; matchStrategy: MatchStrategy };

export type CollectPlan = {
  id: string;
  kind: DatasetKind;
  label: string;
  articleId: string | null;
  /** 元記事の URL が分かるときだけ（Google ニュースの中継 URL は入れない） */
  articleUrl: string | null;
  sourceDomain: string | null;
  lang: string | null;
  queries: Partial<Record<Platform, PlannedQuery>>;
};

/** 計画を作れない（記事に公開日時が無い、見出しから検索語が取れない など）。やり直しても同じなので permanent_error */
export class PlanError extends Error {}

const DAY = 24 * 60 * 60 * 1000;

/** データセット ID に使えるようにする。日本語は残し、記号と空白だけを置き換える */
export function slugify(s: string): string {
  const slug = s
    .trim()
    .replace(/[^\p{L}\p{N}\s._-]/gu, "")
    .replace(/[\s._]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "q";
}

const hash8 = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 8);
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");

/** 読める slug だけだと別の語が同じ ID になりうるので、検索条件のハッシュを足す */
export function keywordDatasetId(query: string, cond: { lang: string | null; days: number }, now = new Date()): string {
  return `kw-${slugify(query)}-${hash8({ query, ...cond })}-${ymd(now)}`;
}

export function accountDatasetId(handle: string, cond: { days: number }, now = new Date()): string {
  return `acct-${slugify(handle)}-${hash8({ handle, ...cond })}-${ymd(now)}`;
}

/** 記事はニュースの記事 ID をそのまま使う（URL から作り直さない） */
export const articleDatasetId = (articleId: string) => `article-${articleId}`;

export function keywordPlan(query: string, cfg: SnsConfig, opts: { lang?: string; days?: number; limit?: number; now?: Date } = {}): CollectPlan {
  const now = opts.now ?? new Date();
  const lang = opts.lang ?? cfg.defaults.lang;
  const days = opts.days ?? cfg.defaults.days;
  const since = new Date(now.getTime() - days * DAY).toISOString();
  const q: PlannedQuery = { query: { text: query, lang, since, limit: opts.limit ?? cfg.defaults.limit }, matchStrategy: "keyword" };
  return {
    id: keywordDatasetId(query, { lang, days }, now),
    kind: "keyword",
    label: query,
    articleId: null,
    articleUrl: null,
    sourceDomain: null,
    lang,
    queries: { bluesky: q, x: q, youtube: q },
  };
}

/** アカウントの最近の投稿を起点にする計画（Bluesky の公開 API・ログイン不要） */
export function accountPlan(handle: string, cfg: SnsConfig, opts: { days?: number; limit?: number; now?: Date } = {}): CollectPlan {
  const now = opts.now ?? new Date();
  const days = opts.days ?? cfg.defaults.days;
  const since = new Date(now.getTime() - days * DAY).toISOString();
  return {
    id: accountDatasetId(handle, { days }, now),
    kind: "account",
    label: `@${handle}`,
    articleId: null,
    articleUrl: null,
    sourceDomain: null,
    lang: null,
    queries: { bluesky: { query: { text: handle, since, limit: opts.limit ?? cfg.defaults.limit }, matchStrategy: "account" } },
  };
}

const SEGMENTER = { ja: new Intl.Segmenter("ja", { granularity: "word" }), en: new Intl.Segmenter("en", { granularity: "word" }) };
const WEAK = new Set("の に は を が と で も や へ から まで など こと ため よう the a an of to in on for and or with is are by at as from".split(" "));

/** 見出しから検索に使う語を取る。媒体名の括弧書きや記号を除き、意味のある語を数語だけ残す */
export function keyTerms(title: string, lang: "ja" | "en", max = lang === "ja" ? 4 : 6): string {
  const clean = title.replace(/[（(【\[].*?[）)】\]]/g, " ").replace(/[「」『』"“”]/g, " ");
  const words: string[] = [];
  for (const seg of SEGMENTER[lang].segment(clean)) {
    const w = seg.segment.trim();
    if (!seg.isWordLike || w.length < 2 || WEAK.has(w.toLowerCase())) continue;
    // ひらがなだけの語は活用の断片になりやすく、検索語として役に立たない
    if (lang === "ja" && /^[぀-ゟ]+$/.test(w)) continue;
    words.push(w);
    if (words.length >= max) break;
  }
  return words.join(" ");
}

export type ArticleInput = Pick<NewsArticle, "id" | "title" | "url" | "googleUrl" | "sourceDomain" | "lang" | "publishedAt">;

/** 元記事の URL があるか。記事をまとめたあとは googleUrl が残ったまま url が元記事に置き換わるので、両方を見る */
export const hasOriginalUrl = (a: Pick<NewsArticle, "url" | "googleUrl">) => a.googleUrl === null || a.url !== a.googleUrl;

/**
 * 記事の広がりを追う計画。
 * - 元記事の URL が分かる → URL で絞る（url）
 * - 中継 URL しか無い → 媒体のドメイン＋見出しの語（domain_terms）、ドメインも無ければ見出しの語だけ（terms）
 * url 以外で集めた投稿は「関連する可能性のある投稿」として扱う
 */
export function articlePlan(a: ArticleInput, cfg: SnsConfig, now = new Date()): CollectPlan {
  const published = a.publishedAt ? new Date(a.publishedAt).getTime() : NaN;
  if (!Number.isFinite(published)) throw new PlanError(`記事 ${a.id} の公開日時が無いか読めません（${a.publishedAt ?? "なし"}）`);
  if (published > now.getTime() + DAY) throw new PlanError(`記事 ${a.id} の公開日時が未来です（${a.publishedAt}）`);
  const since = new Date(published - DAY).toISOString();
  const limit = cfg.defaults.limit;
  const original = hasOriginalUrl(a);
  const terms = keyTerms(a.title, a.lang);
  const domain = a.sourceDomain ?? undefined;

  let bluesky: PlannedQuery;
  if (original) bluesky = { query: { url: a.url, domain, since, limit }, matchStrategy: "url" };
  else if (terms && domain) bluesky = { query: { domain, text: terms, since, limit }, matchStrategy: "domain_terms" };
  else if (terms) bluesky = { query: { text: terms, lang: a.lang, since, limit }, matchStrategy: "terms" };
  else throw new PlanError(`記事 ${a.id} は元の URL が無く、見出しから検索語も取れません`);

  return {
    id: articleDatasetId(a.id),
    kind: "article",
    label: a.title,
    articleId: a.id,
    articleUrl: original ? a.url : null,
    sourceDomain: a.sourceDomain,
    lang: a.lang,
    // X は同じ条件で、投稿の日時が直近 7 日の分だけを検索する（取れない期間は coverageGap に残る）。YouTube はまだ移していない
    queries: { bluesky, x: bluesky },
  };
}

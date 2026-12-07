// articles.json の読み書きと、記事の重複排除・状態変更。
// 状態変更の意味論は paper-collector の src/store/status.ts (updatePaper) と揃えてある。

import { createHash } from "node:crypto";
import fs from "node:fs";
import { writeFileAtomic } from "@research-desk/shared";
import type { ArticlesFile, NewsArticle, NewsStatus } from "./types.js";
import { ARTICLES_JSON, DISMISSED_JSON } from "./paths.js";
import { normalizeUrl } from "./rss.js";

export function loadArticlesFile(path = ARTICLES_JSON): ArticlesFile {
  if (!fs.existsSync(path)) return { updatedAt: "", articles: [] };
  return JSON.parse(fs.readFileSync(path, "utf8")) as ArticlesFile;
}

export function saveArticlesFile(path: string, articles: NewsArticle[]): void {
  writeFileAtomic(path, JSON.stringify({ updatedAt: new Date().toISOString(), articles } satisfies ArticlesFile, null, 2) + "\n");
}

// 状態と読んだ日時は組で動くので、どちらかが変わっていれば 3 つとも最新の値を使う
const USER_FIELDS = ["status", "memo", "readAt"] as const;

/**
 * 収集・並べ直しの結果を保存する。処理のあいだに画面で変えた状態・メモは、保存の直前に読み直して引き継ぐ。
 * 処理中に足された記事は残し、処理中に外された記事は外す（論文の savePapersKeepingEdits と同じ考え方）
 */
export function saveArticlesKeepingEdits(path: string, articles: NewsArticle[], snapshot: NewsArticle[]): NewsArticle[] {
  const latest = loadArticlesFile(path).articles;
  const before = new Map(snapshot.map((a) => [a.id, a]));
  const now = new Map(latest.map((a) => [a.id, a]));
  const result: NewsArticle[] = [];
  const seen = new Set<string>();
  for (const a of articles) {
    seen.add(a.id);
    const b = before.get(a.id);
    const n = now.get(a.id);
    if (b && !n) continue;
    if (b && n && USER_FIELDS.some((f) => (b[f] ?? null) !== (n[f] ?? null))) {
      result.push({ ...a, status: n.status, memo: n.memo, readAt: n.readAt });
      continue;
    }
    result.push(a);
  }
  for (const [id, n] of now) if (!seen.has(id) && !before.has(id)) result.push(n);
  saveArticlesFile(path, result);
  return result;
}

/** 見出しの正規化。空白と記号を除いて小文字化する */
function normalizeHeadline(title: string): string {
  return title.toLowerCase().replace(/[\s\p{S}\p{P}]+/gu, "");
}

/**
 * 重複判定の基本キー。正規化した URL で比べる。
 * 加えて mergeArticles では headlineKey（媒体ドメイン＋正規化見出し）でも一致とみなす。
 * Google ニュース経由の中継 URL と、専門媒体 RSS 由来の元 URL を 1 件にまとめるため。
 */
export function articleKey(a: NewsArticle): string {
  const url = normalizeUrl(a.url);
  return url ?? `headline:${a.sourceDomain ?? ""}:${normalizeHeadline(a.title)}`;
}

/** 「媒体ドメイン＋正規化見出し」。中継 URL と元 URL で分かれた同じ記事を畳むのに使う */
export function headlineKey(a: NewsArticle): string | null {
  const title = normalizeHeadline(a.title);
  if (!a.sourceDomain || !title) return null;
  return `${a.sourceDomain.toLowerCase()}|${title}`;
}

/** 正規化 URL の sha1 から id を作る。マージで元 URL に差し替わっても id は既存を保つ */
export function articleId(a: Pick<NewsArticle, "url">): string {
  const key = normalizeUrl(a.url) ?? a.url;
  return `news-${createHash("sha1").update(key).digest("hex").slice(0, 12)}`;
}

function unionQueries(a: string[], b: string[]): string[] {
  return [...a, ...b.filter((q) => !a.includes(q))];
}

function mergePair(base: NewsArticle, other: NewsArticle): NewsArticle {
  let url = base.url;
  let googleUrl = base.googleUrl;
  if (base.googleUrl !== null && other.googleUrl === null) {
    // 片方が Google 中継 URL、片方が元 URL なら元 URL を採る。中継 URL は googleUrl に残す
    url = other.url;
    googleUrl = base.url;
  } else if (base.googleUrl === null && other.googleUrl !== null) {
    googleUrl = other.googleUrl;
  }
  return {
    ...base,
    url,
    googleUrl,
    // Google 由来の snippet は空なので、元 URL 側の中身で埋める
    snippet: base.snippet || other.snippet,
    publishedAt: base.publishedAt ?? other.publishedAt,
    sourceName: base.sourceName ?? other.sourceName,
    sourceDomain: base.sourceDomain ?? other.sourceDomain,
    matchedQueries: unionQueries(base.matchedQueries, other.matchedQueries),
  };
}

/**
 * existing（前回までの記事）に incoming（今回の取得分）を統合する。
 * 同じ記事は既存の id / status / memo / readAt / collectedAt を保ち、
 * matchedQueries だけ和集合にする。並びは publishedAt の新しい順（null は末尾）。
 */
export function mergeArticles(existing: NewsArticle[], incoming: NewsArticle[]): NewsArticle[] {
  const entries: NewsArticle[] = [];
  const indexByUrl = new Map<string, number>();
  const indexByHeadline = new Map<string, number>();

  const reindex = (i: number): void => {
    const a = entries[i];
    const url = normalizeUrl(a.url);
    if (url) indexByUrl.set(url, i);
    const headline = headlineKey(a);
    if (headline) indexByHeadline.set(headline, i);
  };

  const find = (a: NewsArticle): number => {
    const url = normalizeUrl(a.url);
    const viaUrl = url ? indexByUrl.get(url) : undefined;
    if (viaUrl !== undefined) return viaUrl;
    const headline = headlineKey(a);
    return headline ? (indexByHeadline.get(headline) ?? -1) : -1;
  };

  for (const a of existing) {
    if (find(a) !== -1) continue; // existing 内で既に重複しているものは触らない
    entries.push(a);
    reindex(entries.length - 1);
  }

  for (const a of incoming) {
    const i = find(a);
    if (i === -1) {
      entries.push(a);
      reindex(entries.length - 1);
      continue;
    }
    entries[i] = mergePair(entries[i], a);
    reindex(i);
  }

  const timeOf = (a: NewsArticle): number | null => {
    if (!a.publishedAt) return null;
    const t = Date.parse(a.publishedAt);
    return Number.isNaN(t) ? null : t;
  };
  return entries.sort((x, y) => {
    const tx = timeOf(x);
    const ty = timeOf(y);
    if (tx === null && ty === null) return 0;
    if (tx === null) return 1;
    if (ty === null) return -1;
    return ty - tx;
  });
}

/**
 * 状態の変更とメモの追記を articles.json に書き戻す。
 * status を省くと状態は変えずにメモだけ足す（トリアージの「保留」で書いたメモなど）。
 * 読了日は reviewed にした時点で付き、reviewed のまま触っても元の日付を保ち、
 * reviewed から外したら null に戻る。
 */
export function updateArticle(
  id: string,
  change: { status?: NewsStatus; memo?: string },
  path = ARTICLES_JSON,
): NewsArticle {
  const file = loadArticlesFile(path);
  const idx = file.articles.findIndex((a) => a.id === id);
  if (idx === -1) throw new Error(`article not found: ${id}`);

  const current = file.articles[idx];
  const status = change.status ?? current.status;
  const note = change.memo?.trim() ?? "";
  const readAt =
    status !== "reviewed"
      ? null
      : current.status === "reviewed"
        ? (current.readAt ?? new Date().toISOString())
        : new Date().toISOString();

  const updated: NewsArticle = {
    ...current,
    status,
    readAt,
    memo: note ? (current.memo ? `${current.memo}\n${note}` : note) : current.memo,
  };

  file.articles[idx] = updated;
  saveArticlesFile(path, file.articles);
  return updated;
}

/** 状態・読了日・メモの組。画面の「元に戻す」で、変更の前と後を受け渡す */
export type ArticleSnapshot = { status: NewsStatus; readAt: string | null; memo: string | null };

/**
 * updateArticle で変えた記事を、変更の前（prev）にそのまま戻す（画面の「元に戻す」）。
 * 変更の後（after）から動いていたら、上書きせずに断る。
 */
export function restoreArticle(id: string, prev: ArticleSnapshot, after: ArticleSnapshot, path = ARTICLES_JSON): NewsArticle {
  const file = loadArticlesFile(path);
  const idx = file.articles.findIndex((a) => a.id === id);
  if (idx === -1) throw new Error(`article not found: ${id}`);

  const current = file.articles[idx];
  if (current.status !== after.status || (current.memo ?? null) !== (after.memo ?? null)) {
    throw new Error("ほかで書き換わったため戻せません");
  }
  const restored: NewsArticle = { ...current, status: prev.status, readAt: prev.readAt, memo: prev.memo };
  file.articles[idx] = restored;
  saveArticlesFile(path, file.articles);
  return restored;
}

// ---- 手元から外した記事（research/news/dismissed.json） ----
// 候補は Discord に回し、手元には溜めない。ここに載った記事は収集し直しても取り込まない。
// 中継 URL と元 URL で分かれても拾えるよう、URL と「媒体＋見出し」の両方で覚える。

type DismissedFile = { updatedAt: string; keys: string[] };

export function dismissKeys(a: NewsArticle): string[] {
  const hk = headlineKey(a);
  return [articleKey(a), ...(hk ? [`headline|${hk}`] : [])];
}

export function loadDismissed(path = DISMISSED_JSON): Set<string> {
  if (!fs.existsSync(path)) return new Set();
  return new Set((JSON.parse(fs.readFileSync(path, "utf8")) as DismissedFile).keys);
}

export function isDismissed(a: NewsArticle, dismissed: Set<string>): boolean {
  return dismissKeys(a).some((k) => dismissed.has(k));
}

/** 記録に足す。足したキーの数を返す */
export function addDismissed(articles: NewsArticle[], path = DISMISSED_JSON): number {
  const keys = loadDismissed(path);
  const before = keys.size;
  for (const a of articles) for (const k of dismissKeys(a)) keys.add(k);
  writeFileAtomic(path, JSON.stringify({ updatedAt: new Date().toISOString(), keys: [...keys].sort() } satisfies DismissedFile, null, 2) + "\n");
  return keys.size - before;
}

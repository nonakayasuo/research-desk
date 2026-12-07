// RSS 2.0 / Atom / RDF(RSS 1.0) を正規化したフィード項目に変換する。
// RSS / Atom の読み取り。本文は保持しない。
// Google ニュースの RSS は各 item に <source url="...">媒体名</source> を持つので
// sourceName / sourceUrl として取り出す。description は見出しへのリンクと媒体名しか
// 持たないため isGoogleNews のときは snippet を空にする。

import { XMLParser } from "fast-xml-parser";

export interface ParsedFeedItem {
  title: string;
  url: string;
  guid: string | null;
  snippet: string;
  publishedAt: Date | null;
  /** Google ニュースの <source> の媒体名。専門媒体 RSS 由来は null */
  sourceName: string | null;
  /** Google ニュースの <source url="..."> の URL。専門媒体 RSS 由来は null */
  sourceUrl: string | null;
}

const SNIPPET_MAX = 200;
const TITLE_MAX = 500;
const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|mc_|ref$|ref_src$|cmpid$|CMP$)/i;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
  parseTagValue: false,
  isArray: (name) => name === "item" || name === "entry",
});

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function textOf(node: unknown): string {
  if (node == null) return "";
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (typeof node === "object") {
    const rec = node as Record<string, unknown>;
    if (typeof rec["#text"] === "string") return rec["#text"];
    if (typeof rec["#text"] === "number") return String(rec["#text"]);
  }
  return "";
}

export function stripHtml(input: string): string {
  return input
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&#x?[0-9a-f]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function clampSnippet(text: string, max = SNIPPET_MAX): string {
  const s = stripHtml(text);
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1).trimEnd()}…`;
}

export function normalizeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    u.hostname = u.hostname.toLowerCase();
    const keep = new URLSearchParams();
    for (const [k, v] of u.searchParams) {
      if (!TRACKING_PARAMS.test(k)) keep.append(k, v);
    }
    u.search = keep.toString();
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Google ニュースが見出しの末尾に付ける「 - 媒体名」を除く。
 * 末尾が媒体名と一致しないときは何もしない。
 */
export function stripSourceSuffix(title: string, sourceName: string | null | undefined): string {
  if (!sourceName) return title;
  const suffix = ` - ${sourceName}`;
  if (title.length <= suffix.length) return title;
  if (!title.toLowerCase().endsWith(suffix.toLowerCase())) return title;
  return title.slice(0, title.length - suffix.length).trimEnd();
}

function sourceOf(entry: Record<string, unknown>): { name: string | null; url: string | null } {
  const raw = entry.source;
  if (raw == null) return { name: null, url: null };
  if (typeof raw === "string" || typeof raw === "number") {
    const name = String(raw).trim();
    return { name: name || null, url: null };
  }
  if (typeof raw !== "object") return { name: null, url: null };
  const rec = raw as Record<string, unknown>;
  const name = textOf(raw).trim();
  const urlRaw = typeof rec["@_url"] === "string" ? rec["@_url"].trim() : "";
  return { name: name || null, url: urlRaw ? normalizeUrl(urlRaw) : null };
}

function parseDate(...candidates: unknown[]): Date | null {
  for (const c of candidates) {
    const s = textOf(c).trim();
    if (!s) continue;
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

function pickLink(entry: Record<string, unknown>): string {
  // Atom: <link href="..." rel="alternate"/>（複数あり得る）
  const links = asArray(entry.link);
  for (const l of links) {
    if (l && typeof l === "object") {
      const rec = l as Record<string, unknown>;
      const rel = String(rec["@_rel"] ?? "alternate");
      const href = String(rec["@_href"] ?? "");
      if (href && (rel === "alternate" || rel === "")) return href;
    }
  }
  // RSS: <link>text</link>
  for (const l of links) {
    const t = textOf(l);
    if (t) return t;
  }
  // 一部のフィードは guid が実 URL
  const guid = entry.guid;
  if (guid && typeof guid === "object") {
    const rec = guid as Record<string, unknown>;
    if (String(rec["@_isPermaLink"]) !== "false" && textOf(guid).startsWith("http")) {
      return textOf(guid);
    }
  } else if (typeof guid === "string" && guid.startsWith("http")) {
    return guid;
  }
  return "";
}

function guidOf(entry: Record<string, unknown>): string | null {
  const raw = entry.guid ?? entry.id;
  const s = textOf(raw).trim();
  return s || null;
}

export interface ParseFeedOptions {
  /** Google ニュースの RSS のとき true。description に中身がないので snippet を空にする */
  isGoogleNews?: boolean;
}

export interface ParseResult {
  items: ParsedFeedItem[];
  /** パース自体は成功したが 0 件、のようなケースを呼び出し側で区別できるように */
  ok: boolean;
}

export function parseFeed(xml: string, max = 60, opts: ParseFeedOptions = {}): ParseResult {
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xml) as Record<string, unknown>;
  } catch {
    return { items: [], ok: false };
  }

  // ルート要素を判定
  const rss = doc.rss as Record<string, unknown> | undefined;
  const rdf = (doc["rdf:RDF"] ?? doc.RDF) as Record<string, unknown> | undefined;
  const feed = doc.feed as Record<string, unknown> | undefined;

  let rawEntries: unknown[] = [];
  if (rss?.channel) {
    const channel = rss.channel as Record<string, unknown>;
    rawEntries = asArray(channel.item);
  } else if (rdf) {
    rawEntries = asArray(rdf.item);
  } else if (feed) {
    rawEntries = asArray(feed.entry);
  } else {
    return { items: [], ok: false };
  }

  const items: ParsedFeedItem[] = [];
  for (const raw of rawEntries.slice(0, max)) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;

    const title = stripHtml(textOf(entry.title)).slice(0, TITLE_MAX);
    const link = pickLink(entry);
    const url = link ? normalizeUrl(link) : null;
    if (!title || !url) continue;

    const snippetSource =
      textOf(entry.description) ||
      textOf(entry.summary) ||
      textOf(entry["content:encoded"]) ||
      textOf(entry.content);

    const src = sourceOf(entry);
    items.push({
      title,
      url,
      guid: guidOf(entry),
      // Google ニュースの description は「見出しへのリンク＋媒体名」だけで中身がない
      snippet: opts.isGoogleNews ? "" : clampSnippet(snippetSource),
      publishedAt: parseDate(
        entry.pubDate,
        entry.published,
        entry.updated,
        entry["dc:date"],
        entry.date,
      ),
      sourceName: src.name,
      sourceUrl: src.url,
    });
  }

  return { items, ok: true };
}

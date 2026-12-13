// Crossref（DOI を出している出版社の論文全般。人文・社会科学や、OpenAlex に要旨の無い論文に強い）から集める。
// 鍵は要らない。連絡先（papers.yaml の contact_email）を付けると混んでいるときに優先される（polite pool）

import { doiKey } from "../filter/relevance.js";
import { formatAuthorList } from "../import/library.js";
import { normalizePaper, type Paper } from "../types.js";
import { fetchWithRetry, paperIdFor, stripMarkup } from "./http.js";

type CrossrefWork = {
  DOI?: string;
  title?: string[];
  author?: { given?: string; family?: string; name?: string }[];
  issued?: { "date-parts"?: (number | null)[][] };
  "container-title"?: string[];
  abstract?: string;
  type?: string;
  URL?: string;
};

const SELECT = "DOI,title,author,issued,container-title,abstract,type,URL";
/** 既定で探す種類（論文・会議録・プレプリント）。本の章は 1 冊の章がまとめて出てくるので、入れるなら papers.yaml の sources.crossref.types に book-chapter を足す */
const TYPES = ["journal-article", "proceedings-article", "posted-content"];

export async function fetchCrossref(
  query: string,
  category: string,
  opts: { maxResults: number; fromDate: string; mailto: string; types?: string[] },
): Promise<Paper[]> {
  const filter = [`from-pub-date:${opts.fromDate}`, ...(opts.types ?? TYPES).map((t) => `type:${t}`)].join(",");
  const params = new URLSearchParams({ "query.bibliographic": query, rows: String(opts.maxResults), filter, select: SELECT });
  if (opts.mailto) params.set("mailto", opts.mailto);
  const res = await fetchWithRetry(`https://api.crossref.org/works?${params}`, {}, { label: "Crossref" });
  if (!res.ok) throw new Error(`Crossref の検索に失敗しました（${res.status}）`);
  const items = ((await res.json()) as { message?: { items?: CrossrefWork[] } }).message?.items ?? [];
  const now = new Date().toISOString();
  return items.map((w) => mapCrossrefWork(w, category, now)).filter((p): p is Paper => !!p);
}

export function mapCrossrefWork(w: CrossrefWork, category: string, now: string): Paper | null {
  const title = stripMarkup(w.title?.[0]);
  if (!title) return null;
  const doi = w.DOI ? doiKey(w.DOI) : null;
  const year = w.issued?.["date-parts"]?.[0]?.[0] ?? null;
  const authors = (w.author ?? []).map((a) => a.name ?? [a.given, a.family].filter(Boolean).join(" ")).filter(Boolean);
  // 要旨は JATS（<jats:p> など）で入っている。先頭の「Abstract」の見出しは外す
  const abstract = stripMarkup(w.abstract)?.replace(/^abstract[:.]?\s+/i, "") ?? null;
  return normalizePaper({
    id: paperIdFor(doi, `crossref-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60)}`),
    category,
    year: typeof year === "number" ? year : null,
    title,
    authors: formatAuthorList(authors),
    url: w.URL ?? (doi ? `https://doi.org/${doi}` : ""),
    doi,
    abstract,
    source: "crossref",
    status: "new",
    collectedAt: now,
    memo: null,
    extra: [],
    venue: stripMarkup(w["container-title"]?.[0]),
  });
}

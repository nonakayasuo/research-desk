// Semantic Scholar（分野を問わない。計算機科学・医学に強く、要旨とオープンアクセスの PDF の場所を持つ）から集める。
// 鍵が無くても使えるが、みんなで同じ枠を分け合うので混んでいると断られる（そのときは待ってやり直す）。
// 鍵（SEMANTIC_SCHOLAR_API_KEY）を .env か画面の「設定 → 鍵」に書くと安定する。https://www.semanticscholar.org/product/api

import { doiKey } from "../filter/relevance.js";
import { formatAuthorList } from "../import/library.js";
import { normalizePaper, type Paper } from "../types.js";
import { fetchWithRetry, paperIdFor } from "./http.js";

type S2Paper = {
  paperId?: string;
  title?: string;
  abstract?: string | null;
  year?: number | null;
  authors?: { name?: string }[];
  venue?: string | null;
  externalIds?: { DOI?: string; ArXiv?: string; PubMed?: string } | null;
  url?: string;
  openAccessPdf?: { url?: string | null } | null;
};

const FIELDS = "title,abstract,year,authors,venue,externalIds,url,openAccessPdf";

export async function fetchSemanticScholar(
  query: string,
  category: string,
  opts: { maxResults: number; fromDate: string; fieldsOfStudy?: string[] },
): Promise<Paper[]> {
  const params = new URLSearchParams({
    query,
    limit: String(Math.min(opts.maxResults, 100)),
    fields: FIELDS,
    publicationDateOrYear: `${opts.fromDate}:`,
  });
  if (opts.fieldsOfStudy?.length) params.set("fieldsOfStudy", opts.fieldsOfStudy.join(","));
  const key = process.env.SEMANTIC_SCHOLAR_API_KEY;
  const res = await fetchWithRetry(
    `https://api.semanticscholar.org/graph/v1/paper/search?${params}`,
    key ? { headers: { "x-api-key": key } } : {},
    { label: "Semantic Scholar", tries: key ? 3 : 5, waitMs: key ? 1500 : 4000 },
  );
  if (!res.ok) throw new Error(`Semantic Scholar の検索に失敗しました（${res.status}）`);
  const data = ((await res.json()) as { data?: S2Paper[] }).data ?? [];
  const now = new Date().toISOString();
  return data.map((w) => mapS2Paper(w, category, now)).filter((p): p is Paper => !!p);
}

export function mapS2Paper(w: S2Paper, category: string, now: string): Paper | null {
  const title = w.title?.trim();
  if (!title) return null;
  const rawDoi = w.externalIds?.DOI ? doiKey(w.externalIds.DOI) : null;
  // arXiv が付けた DOI（10.48550/arxiv.…）は arXiv の論文として扱う
  const arxivDoi = rawDoi?.match(/^10\.48550\/arxiv\.(.+)$/)?.[1] ?? null;
  const doi = arxivDoi ? null : rawDoi;
  const arxiv = w.externalIds?.ArXiv ?? arxivDoi;
  // arXiv の論文は arXiv の収集と同じ ID・リンクにそろえる（同じ論文が二重にならないように）
  const id = arxiv && !doi ? `arxiv-${arxiv}` : paperIdFor(doi, `s2-${w.paperId ?? title.slice(0, 40)}`);
  return normalizePaper({
    id,
    category,
    year: w.year ?? null,
    title,
    authors: formatAuthorList((w.authors ?? []).map((a) => a.name ?? "")),
    url: arxiv && !doi ? `https://arxiv.org/abs/${arxiv}` : doi ? `https://doi.org/${doi}` : (w.url ?? ""),
    doi,
    abstract: w.abstract?.trim() || null,
    // arXiv にしかない論文は arXiv の論文として扱う（査読なしの印・照合のしかたを arXiv の収集とそろえる）
    source: arxiv && !doi ? "arxiv" : "semanticscholar",
    status: "new",
    collectedAt: now,
    memo: null,
    extra: w.url ? [{ label: "Semantic Scholar", url: w.url }] : [],
    venue: w.venue?.trim() || (arxiv ? "arXiv" : null),
    oaUrl: w.openAccessPdf?.url || null,
  });
}

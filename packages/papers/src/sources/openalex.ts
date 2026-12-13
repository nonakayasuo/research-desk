import type { Paper } from "../types.js";
import { doiKey, slugify } from "../filter/relevance.js";
import { normalizePaper } from "../types.js";
import { OPENALEX_ROOT, openAlexFetch } from "./openalex-auth.js";

type OpenAlexSource = {
  id?: string;
  display_name?: string;
  summary_stats?: { "2yr_mean_citedness"?: number };
};

type OpenAlexAuthor = { display_name?: string };
type OpenAlexWork = {
  id?: string;
  display_name?: string;
  publication_year?: number | null;
  doi?: string | null;
  cited_by_count?: number;
  fwci?: number | null;
  abstract_inverted_index?: Record<string, number[]> | null;
  authorships?: { author?: OpenAlexAuthor }[];
  primary_location?: {
    landing_page_url?: string | null;
    pdf_url?: string | null;
    source?: OpenAlexSource | null;
  };
  open_access?: { oa_url?: string | null };
  best_oa_location?: { pdf_url?: string | null; landing_page_url?: string | null } | null;
};

type OpenAlexResponse = { results?: OpenAlexWork[] };

/**
 * DOI で 1 本引く（文献庫への取り込み）。見つからなければ null。
 * arXiv の論文は DOI（10.48550/arXiv.xxxx）で引ける
 */
export async function fetchOpenAlexByDoi(doi: string, category: string, mailto: string): Promise<Paper | null> {
  const key = doiKey(doi);
  if (!key) return null;
  const params = mailto ? `?${new URLSearchParams({ mailto })}` : "";
  const res = await openAlexFetch(`${OPENALEX_ROOT}/works/https://doi.org/${encodeURIComponent(key)}${params}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`OpenAlex error ${res.status}: ${key}`);
  return mapOpenAlexWork((await res.json()) as OpenAlexWork, category, new Date().toISOString());
}

function decodeAbstract(index: Record<string, number[]> | null | undefined): string | null {
  if (!index) return null;
  const pairs: [number, string][] = [];
  for (const [word, positions] of Object.entries(index)) {
    for (const pos of positions) pairs.push([pos, word]);
  }
  pairs.sort((a, b) => a[0] - b[0]);
  return pairs.map(([, w]) => w).join(" ") || null;
}

function formatAuthors(authorships: OpenAlexWork["authorships"]): string | null {
  const names = (authorships ?? [])
    .map((a) => a.author?.display_name)
    .filter(Boolean) as string[];
  if (!names.length) return null;
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 3).join(", ")} 他`;
}

function pickUrl(work: OpenAlexWork): string {
  return (
    work.primary_location?.landing_page_url ??
    work.open_access?.oa_url ??
    work.primary_location?.pdf_url ??
    work.doi ??
    work.id ??
    ""
  );
}

/** オープンアクセスで読める版の場所。PDF そのものを優先し、無ければ OA の版のページ */
export function pickOaUrl(work: Pick<OpenAlexWork, "open_access" | "best_oa_location">): string | null {
  return work.best_oa_location?.pdf_url || work.open_access?.oa_url || null;
}

export function mapOpenAlexWork(work: OpenAlexWork, category: string, collectedAt: string): Paper {
  const title = work.display_name ?? "Untitled";
  const doi = work.doi ? doiKey(work.doi) : null;
  const id = doi ? `doi-${doi.replace(/[^a-z0-9]/gi, "-")}` : `openalex-${slugify(title)}`;
  const source = work.primary_location?.source;

  return normalizePaper({
    id,
    category,
    year: work.publication_year ?? null,
    title,
    authors: formatAuthors(work.authorships),
    url: pickUrl(work),
    doi,
    abstract: decodeAbstract(work.abstract_inverted_index),
    source: "openalex",
    status: "new",
    collectedAt,
    memo: null,
    extra: [],
    venue: source?.display_name ?? null,
    citedByCount: work.cited_by_count ?? null,
    fwci: work.fwci ?? null,
    journalCitedness: source?.summary_stats?.["2yr_mean_citedness"] ?? null,
    oaUrl: pickOaUrl(work),
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 429（レート制限）と 5xx は一時的な失敗なので待って作り直す。
 * ここで諦めると collect 全体が落ちて、それまでの取得結果ごと失われる。
 */
async function fetchWithRetry(url: string, label: string, attempts = 4): Promise<Response> {
  let lastStatus = 0;
  for (let i = 0; i < attempts; i++) {
    const res = await openAlexFetch(url);
    if (res.ok) return res;
    lastStatus = res.status;
    if (res.status !== 429 && res.status < 500) break;
    const waitMs = 2000 * 2 ** i;
    console.warn(`[collect] ${lastStatus} for "${label}" — ${waitMs}ms 待って再試行 (${i + 1}/${attempts})`);
    await sleep(waitMs);
  }
  throw new Error(`OpenAlex error ${lastStatus}: ${label}`);
}

export async function fetchOpenAlex(
  query: string,
  category: string,
  opts: {
    perPage: number;
    fromDate: string;
    mailto: string;
    /** 例: ["article","review"] を渡すと preprint が落ちる */
    types?: string[];
    /** 例: ["journal","conference"] を渡すとリポジトリ収載が落ちる */
    sourceTypes?: string[];
    /** 何ページ目か（1 から） */
    page?: number;
  },
): Promise<Paper[]> {
  const filters = [`from_publication_date:${opts.fromDate}`];
  if (opts.types?.length) filters.push(`type:${opts.types.join("|")}`);
  if (opts.sourceTypes?.length) {
    filters.push(`primary_location.source.type:${opts.sourceTypes.join("|")}`);
  }

  const params = new URLSearchParams({
    search: query,
    sort: "cited_by_count:desc",
    per_page: String(opts.perPage),
    page: String(opts.page ?? 1),
    ...(opts.mailto ? { mailto: opts.mailto } : {}),
    filter: filters.join(","),
  });

  const url = `${OPENALEX_ROOT}/works?${params}`;
  const res = await fetchWithRetry(url, query);

  const data = (await res.json()) as OpenAlexResponse;
  const now = new Date().toISOString();

  return (data.results ?? []).map((work) => mapOpenAlexWork(work, category, now));
}

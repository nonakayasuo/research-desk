import { doiKey } from "../filter/relevance.js";
import { loadGuardrails } from "../config.js";
import { arxivYearMatches, parseArxivId } from "../validate/arxiv-id.js";
import { titlesMatch } from "../validate/title-similarity.js";
import type { Paper, QualityFlag } from "../types.js";
import { OPENALEX_ROOT, openAlexFetch } from "../sources/openalex-auth.js";
import { pickOaUrl } from "../sources/openalex.js";

/** 連絡先（OpenAlex の polite pool 用）。設定が空なら付けない */
function mailtoQuery(mailto: string): string {
  return mailto ? `?mailto=${encodeURIComponent(mailto)}` : "";
}

type OpenAlexSource = {
  display_name?: string;
  summary_stats?: { "2yr_mean_citedness"?: number };
};

type OpenAlexAuthorship = {
  institutions?: { country_code?: string | null }[];
};

type OpenAlexWork = {
  authorships?: OpenAlexAuthorship[];
  title?: string;
  cited_by_count?: number;
  fwci?: number | null;
  publication_year?: number | null;
  primary_location?: { source?: OpenAlexSource | null };
  open_access?: { oa_url?: string | null };
  best_oa_location?: { pdf_url?: string | null } | null;
};

export type EnrichPatch = Partial<Paper> & {
  matchedTitle?: string;
};

const sourceCache = new Map<string, number | null>();

async function fetchSourceCitedness(
  sourceId: string,
  mailto: string,
): Promise<number | null> {
  const id = sourceId.replace(/^https:\/\/openalex\.org\//, "");
  if (sourceCache.has(id)) return sourceCache.get(id) ?? null;

  const url = `${OPENALEX_ROOT}/sources/${id}${mailtoQuery(mailto)}`;
  try {
    const res = await openAlexFetch(url);
    if (!res.ok) {
      sourceCache.set(id, null);
      return null;
    }
    const data = (await res.json()) as OpenAlexSource;
    const v = data.summary_stats?.["2yr_mean_citedness"] ?? null;
    sourceCache.set(id, v);
    return v;
  } catch {
    sourceCache.set(id, null);
    return null;
  }
}

function workToPatch(
  work: OpenAlexWork & {
    primary_location?: { source?: OpenAlexSource & { id?: string } | null };
  },
  mailto: string,
): Promise<EnrichPatch | null> {
  return (async () => {
    let journalCitedness: number | null = null;
    const sourceId = work.primary_location?.source?.id;
    if (sourceId) {
      journalCitedness = await fetchSourceCitedness(sourceId, mailto);
    }

    const countries = [
      ...new Set(
        (work.authorships ?? [])
          .flatMap((a) => a.institutions ?? [])
          .map((i) => i.country_code)
          .filter((c): c is string => !!c),
      ),
    ];

    return {
      countries: countries.length ? countries : null,
      citedByCount: work.cited_by_count ?? null,
      fwci: work.fwci ?? null,
      year: work.publication_year ?? null,
      venue: work.primary_location?.source?.display_name ?? null,
      journalCitedness,
      oaUrl: pickOaUrl(work),
      matchedTitle: work.title ?? undefined,
    };
  })();
}

function validatePatch(
  paper: Paper,
  patch: EnrichPatch,
): { ok: boolean; flags: QualityFlag[] } {
  const guardrails = loadGuardrails();
  const flags: QualityFlag[] = [];

  if (patch.matchedTitle && !titlesMatch(paper.title, patch.matchedTitle, guardrails.enrich.title_similarity_min)) {
    return { ok: false, flags: ["enrich_unmatched"] };
  }

  if (
    paper.source === "arxiv" &&
    patch.year != null &&
    !arxivYearMatches(
      paper.id,
      patch.year,
      paper.url,
      guardrails.enrich.arxiv_year_tolerance,
    )
  ) {
    return { ok: false, flags: ["enrich_mismatch"] };
  }

  return { ok: true, flags };
}

function applyWorkMetrics(p: Paper, patch: EnrichPatch): Paper {
  return {
    ...p,
    countries: patch.countries ?? p.countries,
    year: patch.year ?? p.year,
    citedByCount: patch.citedByCount ?? p.citedByCount,
    fwci: patch.fwci ?? p.fwci,
    venue: patch.venue ?? p.venue,
    journalCitedness: patch.journalCitedness ?? p.journalCitedness,
    oaUrl: patch.oaUrl ?? p.oaUrl,
  };
}

function restoreArxivDefaults(paper: Paper, flags: QualityFlag[]): Paper {
  const info = parseArxivId(paper.id, paper.url);
  const flagsSet = new Set<QualityFlag>([...paper.qualityFlags, ...flags, "preprint"]);
  if (!flagsSet.has("enrich_unmatched") && !flagsSet.has("enrich_mismatch")) {
    flagsSet.add("enrich_unmatched");
  }

  return {
    ...paper,
    year: info?.year ?? paper.year,
    venue: "arXiv",
    citedByCount: 0,
    fwci: null,
    journalCitedness: null,
    qualityFlags: [...flagsSet],
  };
}

async function fetchOpenAlexWorkByUrl(
  workUrl: string,
  mailto: string,
): Promise<OpenAlexWork | null> {
  const url = `${workUrl}${mailtoQuery(mailto)}`;
  const res = await openAlexFetch(url);
  if (res.status === 404) return null;
  if (!res.ok) return null;
  try {
    return (await res.json()) as OpenAlexWork;
  } catch {
    return null;
  }
}

export async function lookupOpenAlexByDoi(
  doi: string,
  mailto: string,
): Promise<EnrichPatch | null> {
  const normalized = doiKey(doi);
  if (!normalized) return null;

  const work = await fetchOpenAlexWorkByUrl(
    `${OPENALEX_ROOT}/works/https://doi.org/${encodeURIComponent(normalized)}`,
    mailto,
  );
  if (!work) return null;
  return workToPatch(work, mailto);
}

export async function lookupOpenAlexByArxivId(
  arxivId: string,
  mailto: string,
): Promise<EnrichPatch | null> {
  const work = await fetchOpenAlexWorkByUrl(
    `${OPENALEX_ROOT}/works/https://arxiv.org/abs/${encodeURIComponent(arxivId)}`,
    mailto,
  );
  if (!work) return null;
  return workToPatch(work, mailto);
}

export async function lookupOpenAlexByTitle(
  title: string,
  mailto: string,
): Promise<EnrichPatch | null> {
  const params = new URLSearchParams({
    search: title.slice(0, 120),
    per_page: "5",
    ...(mailto ? { mailto } : {}),
  });
  const res = await openAlexFetch(`${OPENALEX_ROOT}/works?${params}`);
  if (!res.ok) return null;

  let data: { results?: OpenAlexWork[] };
  try {
    data = (await res.json()) as { results?: OpenAlexWork[] };
  } catch {
    return null;
  }

  const guardrails = loadGuardrails();
  for (const work of data.results ?? []) {
    if (!work.title) continue;
    if (!titlesMatch(title, work.title, guardrails.enrich.title_similarity_min)) {
      continue;
    }
    return workToPatch(work, mailto);
  }
  return null;
}

export async function enrichPaperFromOpenAlex(
  paper: Paper,
  mailto: string,
): Promise<Paper> {
  const guardrails = loadGuardrails();
  let patch: EnrichPatch | null = null;

  if (paper.doi && guardrails.enrich.prefer_doi) {
    patch = await lookupOpenAlexByDoi(paper.doi, mailto);
  }

  if (!patch && paper.source === "arxiv") {
    const info = parseArxivId(paper.id, paper.url);
    if (info) {
      patch = await lookupOpenAlexByArxivId(info.id, mailto);
    }
  }

  if (!patch && paper.source !== "manual") {
    patch = await lookupOpenAlexByTitle(paper.title, mailto);
  }

  if (!patch) {
    if (paper.source === "arxiv") {
      return restoreArxivDefaults(paper, ["enrich_unmatched"]);
    }
    return paper;
  }

  const { ok, flags } = validatePatch(paper, patch);
  if (!ok) {
    if (paper.source === "arxiv") {
      return restoreArxivDefaults(paper, flags);
    }
    return { ...paper, qualityFlags: [...new Set([...paper.qualityFlags, ...flags])] };
  }

  const enriched = applyWorkMetrics(paper, patch);
  const qualityFlags = [...paper.qualityFlags];
  if (paper.source === "arxiv" && !isEnrichedPublishedVenue(enriched.venue)) {
    if (!qualityFlags.includes("preprint")) qualityFlags.push("preprint");
  }

  return { ...enriched, qualityFlags };
}

function isEnrichedPublishedVenue(venue: string | null): boolean {
  if (!venue) return false;
  return !venue.toLowerCase().includes("arxiv");
}

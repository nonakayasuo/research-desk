// 起点の論文から、参考文献（後ろ向き）と被引用（前向き）をたどって候補にする（docs/library-design.md §4 のスノーボール）。
// OpenAlex で引き、結果は papers/snowball.json に 7 日取り置く（開き直すたびに問い合わせない）。
// 選んだ論文は文献庫に入れる（取り込みと同じ。手で足した論文として「採用」に入り、起点と同じコレクションに入る）

import fs from "node:fs";
import { writeFileAtomic } from "@research-desk/shared";
import { loadConfig } from "../config.js";
import { normalizeTitle, scoreRelevance } from "../filter/relevance.js";
import { addToLibrary, type ImportResult } from "../import/library.js";
import { cachedWork, getJson, q } from "../network/fetch.js";
import { PAPERS_JSON, SNOWBALL_JSON } from "../paths.js";
import { OPENALEX_ROOT } from "../sources/openalex-auth.js";
import { mapOpenAlexWork } from "../sources/openalex.js";
import { addToShelves, loadLibrary, shelfOf } from "../store/collections.js";
import { loadPapersFile, paperKey } from "../store/merge.js";
import { normalizePaper, type Paper, type PaperStatus } from "../types.js";

export type Direction = "references" | "citations";

export type SnowballCandidate = {
  paper: Paper;
  /** 手元にあればその状態（無ければ null） */
  have: PaperStatus | null;
  /** 起点の分類の判定に通るか（研究テーマに合いそうか） */
  fits: boolean;
};

export type SnowballResult = {
  seedId: string;
  direction: Direction;
  fetchedAt: string;
  /** OpenAlex で起点が見つからなかった */
  notFound?: boolean;
  /** 参考文献の総数・被引用の総数（ここに出したのはその一部のことがある） */
  total: number;
  candidates: SnowballCandidate[];
};

type Store = Record<string, Omit<SnowballResult, "candidates"> & { papers: Paper[] }>;

const KEEP_DAYS = 7;
const MAX_REFERENCES = 200;
const MAX_CITATIONS = 100;
const SELECT =
  "id,doi,display_name,title,publication_year,authorships,abstract_inverted_index,primary_location,cited_by_count,fwci,open_access,best_oa_location,type";

const storeKey = (seedId: string, d: Direction) => `${d}:${seedId}`;

function loadStore(): Store {
  try {
    return JSON.parse(fs.readFileSync(SNOWBALL_JSON, "utf8")) as Store;
  } catch {
    return {};
  }
}

function saveStore(s: Store): void {
  // 古いものは捨てる
  const cut = Date.now() - KEEP_DAYS * 86400_000;
  const kept = Object.fromEntries(Object.entries(s).filter(([, v]) => Date.parse(v.fetchedAt) >= cut));
  writeFileAtomic(SNOWBALL_JSON, `${JSON.stringify(kept)}\n`);
}

/** OpenAlex の works を ID で何本か引く（50 本ずつ） */
async function worksByIds(ids: string[]): Promise<unknown[]> {
  const out: unknown[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const res = await getJson(`${OPENALEX_ROOT}/works?${q({ filter: `openalex_id:${chunk.join("|")}`, "per-page": "50", select: SELECT })}`);
    out.push(...(res?.results ?? []));
  }
  return out;
}

/** 起点を引用している論文（被引用の多い順） */
async function citingWorks(workId: string, max: number): Promise<{ works: unknown[]; total: number }> {
  const res = await getJson(
    `${OPENALEX_ROOT}/works?${q({ filter: `cites:${workId}`, sort: "cited_by_count:desc", "per-page": String(Math.min(max, 200)), select: SELECT })}`,
  );
  return { works: res?.results ?? [], total: res?.meta?.count ?? (res?.results ?? []).length };
}

/** 手元の論文と、ここで出した候補に印を付ける（手元にあるか・テーマに合いそうか） */
export function markCandidates(papers: Paper[], seed: Paper, mine: Paper[] = loadPapersFile(PAPERS_JSON).papers): SnowballCandidate[] {
  const byKey = new Map<string, PaperStatus>();
  for (const p of mine) {
    byKey.set(paperKey(p), p.status);
    byKey.set(`title:${normalizeTitle(p.title)}`, p.status);
  }
  const config = loadConfig();
  const rule = config.categories?.[seed.category]?.relevance;
  const min = config.limits?.min_relevance_score ?? 2;
  return papers
    .map((p) => ({
      paper: p,
      have: byKey.get(paperKey(p)) ?? byKey.get(`title:${normalizeTitle(p.title)}`) ?? null,
      fits: scoreRelevance(seed.category, p.title, p.abstract, min, rule).passed,
    }))
    .sort((a, b) => Number(!!a.have) - Number(!!b.have) || Number(b.fits) - Number(a.fits) || (b.paper.citedByCount ?? 0) - (a.paper.citedByCount ?? 0));
}

/** たどる。取り置きが新しければそれを使う（refresh で取り直す） */
export async function snowball(seedId: string, direction: Direction, opts: { refresh?: boolean } = {}): Promise<SnowballResult> {
  const mine = loadPapersFile(PAPERS_JSON).papers.map((p) => normalizePaper(p));
  const seed = mine.find((p) => p.id === seedId);
  if (!seed) throw new Error("その論文は手元にありません");
  const store = loadStore();
  const hit = store[storeKey(seedId, direction)];
  if (hit && !opts.refresh && Date.now() - Date.parse(hit.fetchedAt) < KEEP_DAYS * 86400_000) {
    return { ...hit, candidates: markCandidates(hit.papers, seed, mine) };
  }

  const now = new Date().toISOString();
  const work = await cachedWork(seed);
  if (!work) return { seedId, direction, fetchedAt: now, notFound: true, total: 0, candidates: [] };

  let raw: unknown[];
  let total: number;
  if (direction === "references") {
    total = work.refs.length;
    raw = await worksByIds(work.refs.slice(0, MAX_REFERENCES));
  } else {
    const c = await citingWorks(work.id, MAX_CITATIONS);
    raw = c.works;
    total = c.total;
  }
  const papers = raw
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((w) => mapOpenAlexWork(w as any, seed.category, now))
    .filter((p) => p.title && p.title !== "Untitled");
  const entry = { seedId, direction, fetchedAt: now, total, papers };
  saveStore({ ...store, [storeKey(seedId, direction)]: entry });
  return { seedId, direction, fetchedAt: now, total, candidates: markCandidates(papers, seed, mine) };
}

/** たどった候補のうち選んだものを文献庫に入れる。起点と同じコレクションに入れ、どこからたどったかをメモに残す */
export function addSnowballPicks(seedId: string, direction: Direction, ids: string[]): ImportResult {
  const entry = loadStore()[storeKey(seedId, direction)];
  if (!entry) throw new Error("たどった結果が古くなりました。もう一度たどってください");
  const seed = loadPapersFile(PAPERS_JSON).papers.find((p) => p.id === seedId);
  const want = new Set(ids);
  const via = direction === "references" ? "の参考文献" : "を引用している論文";
  const picks = entry.papers
    .filter((p) => want.has(p.id))
    .map((p) => ({ ...p, memo: seed ? `「${seed.title}」${via}からたどった` : null }));
  if (!picks.length) throw new Error("入れる論文を選んでください");
  const result = addToLibrary(picks);
  const collections = shelfOf(loadLibrary(), seedId).collections;
  if (collections.length) addToShelves(result.ids.map((paperId) => ({ paperId, collections })));
  return result;
}

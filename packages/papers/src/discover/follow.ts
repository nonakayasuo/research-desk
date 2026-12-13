// 著者・掲載誌を追いかける（docs/library-design.md §4）。
// 論文の詳細から、その論文の著者と掲載誌を選んで追いかけ始め、毎週の収集でその新しい論文を候補にする

import { normalizeTitle } from "../filter/relevance.js";
import { cachedWork, getJson, q, shortId } from "../network/fetch.js";
import { PAPERS_JSON } from "../paths.js";
import { OPENALEX_ROOT } from "../sources/openalex-auth.js";
import { mapOpenAlexWork } from "../sources/openalex.js";
import { loadFollows, type Follow, type FollowKind } from "../store/follows.js";
import { loadPapersFile } from "../store/merge.js";
import { normalizePaper, type Paper } from "../types.js";

export type FollowTarget = { kind: FollowKind; id: string; name: string; detail: string | null; following: boolean };

const SELECT =
  "id,doi,display_name,title,publication_year,publication_date,authorships,abstract_inverted_index,primary_location,cited_by_count,fwci,open_access,best_oa_location,type";

/** 論文の著者と掲載誌（OpenAlex の ID 付き）。追いかけているものに印を付ける */
export async function followTargets(paperId: string): Promise<{ notFound: boolean; targets: FollowTarget[] }> {
  const p = loadPapersFile(PAPERS_JSON).papers.find((x) => x.id === paperId);
  if (!p) throw new Error("その論文は手元にありません");
  const work = await cachedWork(normalizePaper(p));
  if (!work) return { notFound: true, targets: [] };
  // 掲載誌の ID は取り置き（つながりの図）に無いので、この論文の記録を引き直す
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const w: any = await getJson(`${OPENALEX_ROOT}/works/${work.id}?${q({ select: "id,authorships,primary_location" })}`);
  const following = new Set(loadFollows().map((f) => f.id));
  const targets: FollowTarget[] = [];
  for (const a of w?.authorships ?? []) {
    if (!a.author?.id) continue;
    const id = shortId(a.author.id);
    if (targets.some((t) => t.id === id)) continue;
    targets.push({ kind: "author", id, name: a.author.display_name ?? id, detail: a.institutions?.[0]?.display_name ?? null, following: following.has(id) });
  }
  const src = w?.primary_location?.source;
  // リポジトリ（arXiv・大学の機関リポジトリなど）は追いかけても論文が多すぎて意味が無い
  if (src?.id && src.type !== "repository") {
    const id = shortId(src.id);
    targets.push({ kind: "venue", id, name: src.display_name ?? id, detail: src.host_organization_name ?? null, following: following.has(id) });
  }
  return { notFound: false, targets };
}

/** 追いかけている著者・掲載誌の、since より後に出た論文（新しい順） */
export async function fetchFollowed(f: Follow, perPage: number, now = new Date().toISOString()): Promise<Paper[]> {
  const filter = `${f.kind === "author" ? "author.id" : "primary_location.source.id"}:${f.id},from_publication_date:${f.since}`;
  const res = await getJson(`${OPENALEX_ROOT}/works?${q({ filter, sort: "publication_date:desc", "per-page": String(Math.min(perPage, 200)), select: SELECT })}`);
  const link = { label: `追いかけ：${f.name}`, url: `https://openalex.org/${f.id}` };
  const seen = new Set<string>();
  return (res?.results ?? [])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((w: any) => mapOpenAlexWork(w, f.category, now))
    .filter((p: Paper) => {
      const k = normalizeTitle(p.title);
      if (!p.title || p.title === "Untitled" || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((p: Paper) => ({ ...p, extra: [...p.extra, link] }));
}

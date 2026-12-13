// 文献庫に論文を足す（docs/library-design.md §3）。
// 取り込んだ論文は「手で足した論文」（source: manual）として papers.manual.json にも書く。
// 収集は manual の論文を papers.json から引き継がず papers.manual.json から入れ直すので、こちらに書かないと次の収集で消える。
// 文献庫に入れたいものなので、最初から「採用」に入れる。手元に同じ論文があれば足さずに、未処理・却下なら「採用」に移す

import fs from "node:fs";
import { writeFileAtomic } from "@research-desk/shared";
import { generateBibliography } from "../export/bibliography.js";
import { doiKey, normalizeTitle, slugify } from "../filter/relevance.js";
import { BIBLIOGRAPHY_MD, PAPERS_JSON, PAPERS_MANUAL_JSON } from "../paths.js";
import { fetchArxivByIds } from "../sources/arxiv.js";
import { fetchOpenAlexByDoi } from "../sources/openalex.js";
import { loadPapersFile, paperKey, savePapersFile } from "../store/merge.js";
import { addToShelves } from "../store/collections.js";
import { linkPdfs } from "../store/pdf.js";
import { normalizePaper, type Paper } from "../types.js";
import { parseBibtex, parseIdentifiers, parseRis, type Identifier, type ImportRecord } from "./parse.js";

export type ImportResult = {
  /** 新しく文献庫に入れた */
  added: Paper[];
  /** 手元にあった（未処理・却下）ものを「採用」に移した */
  moved: Paper[];
  /** もう文献庫（採用・読了）にあった */
  already: Paper[];
  /** 渡した順に、文献庫での ID（手元にあった論文は手元の ID） */
  ids: string[];
};

const AUTHOR_LIMIT = 3;

/** 著者の並びを、収集と同じ書き方（3 人まで。それより多ければ「他」）にする */
export function formatAuthorList(names: string[], more = false): string | null {
  const n = names.map((s) => s.trim()).filter(Boolean);
  if (!n.length) return null;
  return n.length <= AUTHOR_LIMIT && !more ? n.join(", ") : `${n.slice(0, AUTHOR_LIMIT).join(", ")} 他`;
}

/** RIS・BibTeX の 1 件を論文にする（ネットワークには出ない。被引用数などはあとの enrich で埋まる） */
export function recordToPaper(r: ImportRecord, category: string, now: string): Paper {
  // arXiv ID しか無ければ arXiv の DOI を付ける（収集のときの enrich が OpenAlex で被引用数などを埋められるように）
  const doi = r.doi ? doiKey(r.doi) : r.arxivId ? `10.48550/arxiv.${r.arxivId.toLowerCase()}` : null;
  const id = r.arxivId ? `arxiv-${r.arxivId}` : doi ? `doi-${doi.replace(/[^a-z0-9]/gi, "-")}` : `import-${slugify(r.title)}`;
  const url = r.url ?? (r.arxivId ? `https://arxiv.org/abs/${r.arxivId}` : doi ? `https://doi.org/${doi}` : "");
  return normalizePaper({
    id,
    category,
    year: r.year,
    title: r.title,
    authors: formatAuthorList(r.authors, r.moreAuthors),
    url,
    doi,
    abstract: r.abstract,
    source: "manual",
    status: "queued",
    collectedAt: now,
    memo: r.note,
    extra: [],
    venue: r.venue ?? (r.arxivId ? "arXiv" : null),
  });
}

/** DOI・arXiv ID の書誌を OpenAlex（arXiv の論文で OpenAlex に無ければ arXiv）で引く */
export async function lookupIdentifiers(
  ids: Identifier[],
  category: string,
  mailto: string,
): Promise<{ papers: Paper[]; notFound: Identifier[]; failed: { id: Identifier; error: string }[] }> {
  const papers: Paper[] = [];
  const notFound: Identifier[] = [];
  const failed: { id: Identifier; error: string }[] = [];
  const arxivRest: string[] = [];
  for (const id of ids) {
    try {
      const doi = id.kind === "doi" ? id.id : `10.48550/arxiv.${id.id}`;
      const p = await fetchOpenAlexByDoi(doi, category, mailto);
      if (p) {
        // arXiv の論文は、収集と同じ ID・リンク（arXiv の要旨のページ）にそろえる
        papers.push(id.kind === "arxiv" ? { ...p, id: `arxiv-${id.id}`, url: `https://arxiv.org/abs/${id.id}` } : p);
      } else if (id.kind === "arxiv") arxivRest.push(id.id);
      else notFound.push(id);
    } catch (e) {
      if (id.kind === "arxiv") arxivRest.push(id.id);
      else failed.push({ id, error: (e as Error).message });
    }
  }
  if (arxivRest.length) {
    try {
      const found = await fetchArxivByIds(arxivRest, category);
      const got = new Set(found.map((p) => p.id.replace(/^arxiv-/, "")));
      papers.push(...found);
      for (const a of arxivRest) if (!got.has(a)) notFound.push({ kind: "arxiv", id: a });
    } catch (e) {
      for (const a of arxivRest) failed.push({ id: { kind: "arxiv", id: a }, error: (e as Error).message });
    }
  }
  return { papers, notFound, failed };
}

/** 手で書いた形のまま残したい欄だけを papers.manual.json に書く（被引用数などは enrich が更新し続けられるように書かない） */
const MANUAL_FIELDS = ["id", "category", "year", "title", "authors", "url", "doi", "abstract", "source", "status", "readAt", "collectedAt", "memo", "extra", "venue"] as const;
const manualRecord = (p: Paper) => Object.fromEntries(MANUAL_FIELDS.map((f) => [f, p[f] ?? null])) as Partial<Paper>;

/** 論文を文献庫に入れる。papers.json と papers.manual.json に書き、文献一覧を作り直す */
export function addToLibrary(incoming: Paper[], now = new Date().toISOString()): ImportResult {
  const file = loadPapersFile(PAPERS_JSON);
  const papers = file.papers.map((p) => normalizePaper(p));
  const byKey = new Map<string, number>();
  const index = (p: Paper, i: number) => {
    byKey.set(paperKey(p), i);
    byKey.set(`title:${normalizeTitle(p.title)}`, i);
    byKey.set(`id:${p.id}`, i);
  };
  papers.forEach(index);
  const find = (p: Paper) => byKey.get(paperKey(p)) ?? byKey.get(`title:${normalizeTitle(p.title)}`) ?? byKey.get(`id:${p.id}`);

  const result: ImportResult = { added: [], moved: [], already: [], ids: [] };
  for (const raw of incoming) {
    const i = find(raw);
    if (i === undefined) {
      const p = normalizePaper({ ...raw, source: "manual", status: "queued", readAt: null, collectedAt: raw.collectedAt ?? now });
      papers.push(p);
      index(p, papers.length - 1);
      result.added.push(p);
      result.ids.push(p.id);
      continue;
    }
    const cur = papers[i];
    result.ids.push(cur.id);
    if (cur.status === "new" || cur.status === "rejected") {
      papers[i] = { ...cur, status: "queued", readAt: null };
      result.moved.push(papers[i]);
    } else result.already.push(cur);
  }
  if (!result.added.length && !result.moved.length) return result;

  savePapersFile(PAPERS_JSON, papers);
  const manual = fs.existsSync(PAPERS_MANUAL_JSON) ? loadPapersFile(PAPERS_MANUAL_JSON).papers : [];
  const movedIds = new Map(result.moved.map((p) => [p.id, p]));
  const nextManual = manual.map((m) => (movedIds.has(m.id) ? { ...m, status: "queued" as const, readAt: null } : m));
  nextManual.push(...(result.added.map(manualRecord) as Paper[]));
  writeFileAtomic(PAPERS_MANUAL_JSON, `${JSON.stringify({ updatedAt: now, papers: nextManual }, null, 2)}\n`);
  fs.writeFileSync(BIBLIOGRAPHY_MD, generateBibliography(papers), "utf8");
  return result;
}

/** 結果の一言 */
export function describeImport(r: ImportResult, extra: { notFound?: number; unknown?: number; failed?: number } = {}): string {
  const parts = [`${r.added.length} 本を文献庫に入れました`];
  if (r.moved.length) parts.push(`手元にあった ${r.moved.length} 本を「採用」に移しました`);
  if (r.already.length) parts.push(`${r.already.length} 本はもう文献庫にありました`);
  if (extra.notFound) parts.push(`${extra.notFound} 件は見つかりませんでした`);
  if (extra.failed) parts.push(`${extra.failed} 件は問い合わせに失敗しました（あとでやり直してください）`);
  if (extra.unknown) parts.push(`${extra.unknown} 行は DOI・arXiv ID として読めませんでした`);
  return parts.join("。");
}

/** ファイルの種類を名前と中身から決める（RIS・BibTeX でなければ null） */
export function fileKind(name: string, text: string): "ris" | "bibtex" | null {
  if (/\.ris$/i.test(name)) return "ris";
  if (/\.(bib|bibtex)$/i.test(name)) return "bibtex";
  const head = text.replace(/^\uFEFF/, "").trimStart();
  if (/^[A-Z][A-Z0-9]  - /.test(head)) return "ris";
  if (/^@\s*[a-zA-Z]+\s*[{(]/m.test(head)) return "bibtex";
  return null;
}

export type ImportInput = {
  /** 貼り付けた DOI・arXiv ID（1 行に 1 つ） */
  ids?: string;
  /** RIS・BibTeX のファイル */
  files?: { name: string; text: string }[];
  /** 入れる分類（papers.yaml の categories） */
  category: string;
  /** OpenAlex の連絡先（papers.yaml の contact_email） */
  mailto: string;
  /** 入れるコレクション（papers/library.json の ID。無ければ入れない） */
  collection?: string | null;
  /** タグにしないキーワード（分類の名前。このアプリの書き出しでは分類の名前がキーワードに入る） */
  skipTags?: string[];
};

/** 貼り付けた ID とファイルをまとめて文献庫に入れる（画面とコマンドで同じ） */
export async function importToLibrary(input: ImportInput): Promise<{ ok: boolean; message: string; result: ImportResult }> {
  const now = new Date().toISOString();
  const papers: Paper[] = [];
  const problems: string[] = [];
  const keywords = new Map<string, string[]>();
  const pdfs = new Map<string, string>();
  const skip = new Set((input.skipTags ?? []).map((k) => k.trim().toLowerCase()));
  for (const f of input.files ?? []) {
    const kind = fileKind(f.name, f.text);
    if (!kind) {
      problems.push(`${f.name} は RIS・BibTeX として読めませんでした`);
      continue;
    }
    const records = kind === "ris" ? parseRis(f.text) : parseBibtex(f.text);
    if (!records.length) problems.push(`${f.name} に論文が見つかりませんでした`);
    for (const r of records) {
      const p = recordToPaper(r, input.category, now);
      papers.push(p);
      // RIS の KW・BibTeX の keywords はタグにする（Zotero のタグはここに書き出される）
      const kw = r.keywords.filter((k) => !skip.has(k.trim().toLowerCase()));
      if (kw.length) keywords.set(p.id, kw);
      // Zotero などが書いた手元の PDF の場所（ファイルがあるものだけ、あとで結び付ける）
      if (r.pdf) pdfs.set(p.id, r.pdf);
    }
  }
  const { ids, unknown } = parseIdentifiers(input.ids ?? "");
  const looked = ids.length ? await lookupIdentifiers(ids, input.category, input.mailto) : { papers: [], notFound: [], failed: [] };
  papers.push(...looked.papers);
  const result = addToLibrary(papers, now);
  // 手元にあった論文は手元の ID で、コレクションに入れ、タグを付ける
  addToShelves(papers.map((p, i) => ({ paperId: result.ids[i], collections: input.collection ? [input.collection] : [], tags: keywords.get(p.id) ?? [] })));
  const linked = linkPdfs(papers.map((p, i) => ({ paperId: result.ids[i], pdf: pdfs.get(p.id) ?? null })));
  const message = [
    describeImport(result, { notFound: looked.notFound.length, failed: looked.failed.length, unknown: unknown.length }),
    ...(linked ? [`手元の PDF を ${linked} 本結び付けました`] : []),
    ...problems,
  ].join("。");
  const ok = result.added.length + result.moved.length + result.already.length > 0;
  return { ok, message, result };
}

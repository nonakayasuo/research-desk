// 論文を文献管理ソフト（Zotero・EndNote・Mendeley・BibTeX）に取り込める形で書き出す（docs/gui-design.md §2.6）。

import { pathToFileURL } from "node:url";
import type { Paper } from "../types.js";

export type CitationFormat = "ris" | "bibtex";
export type ExportScope = "adopted" | "all";

/** 書き出す論文。adopted は「採用」と「読了」、all は却下以外 */
export function papersToExport(papers: Paper[], scope: ExportScope): Paper[] {
  return papers.filter((p) => (scope === "adopted" ? p.status === "queued" || p.status === "reviewed" : p.status !== "rejected"));
}

/** 著者の文字列（"A, B, C" や "A, B, C 他"）を名前の並びにする。others = 4 人目以降を省いている */
export function splitAuthors(authors: string | null): { names: string[]; others: boolean } {
  if (!authors) return { names: [], others: false };
  let s = authors.trim();
  const others = /(\s他|,?\s*et al\.?)$/i.test(s);
  if (others) s = s.replace(/(\s他|,?\s*et al\.?)$/i, "").trim();
  return { names: s.split(/\s*[,;]\s*/).filter(Boolean), others };
}

type Kind = "article" | "conference" | "preprint";

const CONF_RE = /proceedings|conference|symposium|workshop|\bconf\b|meeting/i;

export function kindOf(p: Paper): Kind {
  if (p.source === "arxiv" || p.qualityFlags?.includes("preprint")) return "preprint";
  if (p.venue && CONF_RE.test(p.venue)) return "conference";
  return "article";
}

function arxivId(p: Paper): string | null {
  const m = /arxiv\.org\/abs\/([^\s?#v]+(?:v\d+)?)/i.exec(p.url);
  return m ? m[1] : null;
}

/** 1 行に収める（RIS・BibTeX の値に改行を入れない） */
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

// ---------- RIS ----------

/** 論文に付けたタグ（papers/library.json）。書き出しのキーワードに分類の名前と並べて入れる（Zotero ではタグになる） */
type TagsOf = (paperId: string) => string[];
const noTags: TagsOf = () => [];
/** 論文に結び付けた手元の PDF（papers/library.json）。Zotero に読み込むと、リンクしたファイルとして付く */
type PdfOf = (paperId: string) => string | null;
const noPdf: PdfOf = () => null;

export function toRis(papers: Paper[], categoryLabel: (id: string) => string = (id) => id, tagsOf: TagsOf = noTags, pdfOf: PdfOf = noPdf): string {
  const out: string[] = [];
  for (const p of papers) {
    const kind = kindOf(p);
    const tag = (k: string, v: string | number | null | undefined) => {
      if (v == null || v === "") return;
      out.push(`${k}  - ${typeof v === "string" ? oneLine(v) : v}`);
    };
    tag("TY", kind === "article" ? "JOUR" : kind === "conference" ? "CONF" : "UNPB");
    tag("TI", p.title);
    for (const a of splitAuthors(p.authors).names) tag("AU", a);
    tag("PY", p.year);
    if (kind === "conference") tag("T2", p.venue);
    else tag("JO", p.venue);
    tag("DO", p.doi);
    tag("UR", p.url);
    const pdf = pdfOf(p.id);
    if (pdf) tag("L1", pathToFileURL(pdf).href);
    tag("AB", p.abstract);
    tag("KW", categoryLabel(p.category));
    for (const t of tagsOf(p.id)) tag("KW", t);
    tag("N1", p.memo);
    tag("ID", p.id);
    out.push("ER  - ", "");
  }
  return out.join("\r\n");
}

// ---------- BibTeX ----------

/** BibTeX の特別な文字を逃がす。英字以外（日本語・アクセント）はそのまま（biber・Zotero は UTF-8 を読める） */
const BIB_ESC: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "{": "\\{",
  "}": "\\}",
  "%": "\\%",
  "&": "\\&",
  "$": "\\$",
  "#": "\\#",
  _: "\\_",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
};

export function bibEscape(s: string): string {
  return oneLine(s).replace(/[\\{}%&$#_~^]/g, (c) => BIB_ESC[c]);
}

const STOP = new Set(["a", "an", "the", "on", "of", "in", "for", "and", "to", "with", "at", "by"]);

/** 引用キー：第一著者の姓 + 年 + 題名の最初の語（例: smith2024tracing）。英数字だけ */
export function citeKey(p: Paper): string {
  const first = splitAuthors(p.authors).names[0] ?? "";
  const surname = first.split(/\s+/).pop() ?? "";
  const word = p.title.split(/\s+/).find((w) => !STOP.has(w.toLowerCase()) && /[a-z]/i.test(w)) ?? "";
  const clean = (s: string) =>
    s
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  return `${clean(surname) || "anon"}${p.year ?? ""}${clean(word)}` || "paper";
}

/** BibTeX の file 欄（Zotero・Better BibTeX の「説明:場所:種類」）。場所の \\ : ; は \\ で逃がす。括弧を含む場所は書かない */
export function bibFile(pdf: string | null): string | null {
  if (!pdf || /[{}]/.test(pdf)) return null;
  return `Full Text PDF:${oneLine(pdf).replace(/[\\:;]/g, (c) => `\\${c}`)}:application/pdf`;
}

export function toBibtex(papers: Paper[], categoryLabel: (id: string) => string = (id) => id, tagsOf: TagsOf = noTags, pdfOf: PdfOf = noPdf): string {
  const used = new Map<string, number>();
  const entries: string[] = [];
  for (const p of papers) {
    const base = citeKey(p);
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    const key = n === 0 ? base : `${base}${String.fromCharCode(97 + ((n - 1) % 26))}${n > 26 ? Math.floor((n - 1) / 26) : ""}`;
    const kind = kindOf(p);
    const { names, others } = splitAuthors(p.authors);
    const fields: [string, string | null][] = [
      ["title", p.title],
      ["author", names.length ? [...names, ...(others ? ["others"] : [])].map(bibEscape).join(" and ") : null],
      ["year", p.year != null ? String(p.year) : null],
      [kind === "conference" ? "booktitle" : "journal", kind === "preprint" ? null : p.venue],
      ["doi", p.doi],
      ["url", p.url],
      ["eprint", kind === "preprint" ? arxivId(p) : null],
      ["archiveprefix", kind === "preprint" && arxivId(p) ? "arXiv" : null],
      ["abstract", p.abstract],
      // keywords はカンマで区切るので、名前の中のカンマは外す
      ["keywords", [categoryLabel(p.category), ...tagsOf(p.id)].map((k) => k.replace(/,/g, " ")).join(", ")],
      ["note", p.memo],
      ["file", bibFile(pdfOf(p.id))],
    ];
    const body = fields
      .filter(([, v]) => v != null && v !== "")
      .map(([k, v]) => {
        // author は名前ごとに逃がし済み。doi・url は逃がさない（biblatex は生のまま読む）
        const val = k === "author" || k === "file" ? v! : k === "doi" || k === "url" ? oneLine(v!) : bibEscape(v!);
        // 題名は大文字小文字を文献スタイルに崩されないよう、もう一重の括弧で包む
        return `  ${k} = {${k === "title" ? `{${val}}` : val}}`;
      })
      .join(",\n");
    entries.push(`@${kind === "article" ? "article" : kind === "conference" ? "inproceedings" : "misc"}{${key},\n${body}\n}\n`);
  }
  return entries.join("\n");
}

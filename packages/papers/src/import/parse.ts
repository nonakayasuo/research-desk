// 文献庫に取り込むものを読む（docs/library-design.md §3）。
// - 貼り付けた DOI・arXiv ID（1 行に 1 つ。URL のままでもよい）
// - RIS・BibTeX のファイル（Zotero・EndNote・Mendeley から書き出したもの。このアプリの書き出しも読み戻せる）
// ここではネットワークに出ない。書誌を OpenAlex・arXiv で埋めるのは lookup.ts

export type Identifier = { kind: "doi" | "arxiv"; id: string };

/** RIS・BibTeX の 1 件。無い欄は null */
export type ImportRecord = {
  title: string;
  authors: string[];
  /** 著者が書き切られていない（BibTeX の and others） */
  moreAuthors: boolean;
  year: number | null;
  doi: string | null;
  arxivId: string | null;
  url: string | null;
  abstract: string | null;
  venue: string | null;
  note: string | null;
  keywords: string[];
  /** 手元の PDF の場所（RIS の L1・L2、BibTeX の file）。無ければ null */
  pdf: string | null;
};

const DOI_RE = /\b(10\.\d{4,9}\/[^\s"<>]+)/i;
// 新しい形（2301.01234、2301.01234v2）と古い形（hep-th/9901001、cs.SI/0112017）
const ARXIV_NEW = /^(\d{4}\.\d{4,5})(v\d+)?$/i;
const ARXIV_OLD = /^([a-z-]+(?:\.[a-z]{2})?\/\d{7})(v\d+)?$/i;

/** DOI を小文字・前置き無しにそろえる（末尾の句読点も外す） */
export function cleanDoi(s: string): string | null {
  const m = s.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "").match(DOI_RE);
  return m ? m[1].replace(/[.,;)\]]+$/, "").toLowerCase() : null;
}

/** arXiv ID（版の番号は外す）。URL・「arXiv:」付きでもよい */
export function cleanArxivId(s: string): string | null {
  const t = s
    .trim()
    .replace(/^https?:\/\/(www\.)?(export\.)?arxiv\.org\/(abs|pdf)\//i, "")
    .replace(/\.pdf$/i, "")
    .replace(/^arxiv:\s*/i, "");
  const m = t.match(ARXIV_NEW) ?? t.match(ARXIV_OLD);
  return m ? m[1] : null;
}

/** 貼り付けた文から DOI・arXiv ID を読む。読めなかった行は unknown に返す（同じものは 1 つにまとめる） */
export function parseIdentifiers(text: string): { ids: Identifier[]; unknown: string[] } {
  const ids: Identifier[] = [];
  const unknown: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[\r\n]+/)) {
    const line = raw.trim();
    if (!line) continue;
    // arXiv の DOI（10.48550/arXiv.xxxx）は arXiv ID として扱う
    const arxivDoi = line.match(/10\.48550\/arxiv\.(.+)$/i);
    const arxiv = cleanArxivId(arxivDoi ? arxivDoi[1] : line);
    const doi = arxiv ? null : cleanDoi(line);
    const id: Identifier | null = arxiv ? { kind: "arxiv", id: arxiv } : doi ? { kind: "doi", id: doi } : null;
    if (!id) {
      unknown.push(line);
      continue;
    }
    const key = `${id.kind}:${id.id.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ids.push(id);
  }
  return { ids, unknown };
}

/** 「姓, 名」を「名 姓」にする（RIS・BibTeX の書き方。カンマが無ければそのまま） */
export function displayName(name: string): string {
  const parts = name.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return name.trim();
  // 「姓, Jr., 名」の形
  const [last, ...rest] = parts;
  const first = rest.length === 2 ? `${rest[1]} ${last}, ${rest[0]}` : `${rest.join(" ")} ${last}`;
  return first.trim();
}

const yearOf = (s: string | undefined | null): number | null => {
  const m = s?.match(/\b(1[5-9]\d\d|20\d\d|21\d\d)\b/);
  return m ? Number(m[1]) : null;
};

const empty = (title: string): ImportRecord => ({ title, authors: [], moreAuthors: false, year: null, doi: null, arxivId: null, url: null, abstract: null, venue: null, note: null, keywords: [], pdf: null });

/** 手元のファイルを指す書き方か（file://・/・~・C:\。EndNote の internal-pdf:// は手元で開けないので含める） */
export const isLocalPath = (s: string) => /^(file:\/\/|internal-pdf:\/\/|\/|~[\/]|[a-zA-Z]:[\\/]|\\\\)/i.test(s.trim());
const isPdfPath = (s: string) => /\.pdf$/i.test(s.trim()) && !/^internal-pdf:/i.test(s.trim());

/**
 * BibTeX の file 欄（Zotero・Better BibTeX・JabRef）から、最初の PDF の場所を取り出す。
 * 「説明:場所:種類」を ; でつなぐ。場所の中の : と \ は \ で逃がしてあることがある（C\:\\Users\\…）
 */
export function bibFilePdf(field: string): string | null {
  const split = (s: string, sep: string) => {
    const out: string[] = [];
    let cur = "";
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "\\" && i + 1 < s.length) {
        cur += s[i] + s[i + 1];
        i++;
      } else if (s[i] === sep) {
        out.push(cur);
        cur = "";
      } else cur += s[i];
    }
    out.push(cur);
    return out;
  };
  const unescape = (s: string) => s.replace(/\\([:;\\{}])/g, "$1");
  for (const entry of split(field, ";")) {
    const parts = split(entry, ":");
    // 説明:場所:種類。逃がしていない C: で割れたときは、真ん中をつなぎ直す
    const raw = parts.length >= 3 ? parts.slice(1, -1).join(":") : parts.length === 2 ? parts[1] : parts[0];
    const p = unescape(raw.trim());
    if (isPdfPath(p) || (parts.length >= 3 && /pdf/i.test(parts.at(-1) ?? "") && p)) return p;
  }
  return null;
}

/* ───────── RIS ───────── */

/** RIS を読む。題名の無い記録は外す */
export function parseRis(text: string): ImportRecord[] {
  const out: ImportRecord[] = [];
  let tags: [string, string][] = [];
  const flush = () => {
    if (tags.length) {
      const r = risRecord(tags);
      if (r) out.push(r);
    }
    tags = [];
  };
  let last: [string, string] | null = null;
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const m = raw.match(/^([A-Z][A-Z0-9])  -(?: (.*))?$/);
    if (m) {
      if (m[1] === "ER") {
        flush();
        last = null;
        continue;
      }
      last = [m[1], (m[2] ?? "").trim()];
      tags.push(last);
    } else if (last && raw.trim()) {
      // 折り返した続きの行
      last[1] += ` ${raw.trim()}`;
    }
  }
  flush();
  return out;
}

function risRecord(tags: [string, string][]): ImportRecord | null {
  const all = (...names: string[]) => tags.filter(([t]) => names.includes(t)).map(([, v]) => v).filter(Boolean);
  const one = (...names: string[]) => {
    for (const n of names) {
      const v = all(n)[0];
      if (v) return v;
    }
    return null;
  };
  const title = one("TI", "T1", "CT", "BT");
  if (!title) return null;
  const r = empty(title);
  r.authors = all("AU", "A1").map(displayName);
  r.year = yearOf(one("PY", "Y1", "DA"));
  const doi = one("DO");
  r.doi = doi ? cleanDoi(doi) : null;
  const urls = all("UR", "L1", "L2");
  // L1・L2 には手元のファイルの場所が入ることがある（Zotero・EndNote）。リンクには使わず、PDF なら結び付ける
  r.url = urls.find((u) => !isLocalPath(u)) ?? null;
  r.pdf = urls.find((u) => isLocalPath(u) && isPdfPath(u)) ?? null;
  r.arxivId = urls.map(cleanArxivId).find(Boolean) ?? (r.doi?.startsWith("10.48550/arxiv.") ? cleanArxivId(r.doi.slice("10.48550/arxiv.".length)) : null);
  r.abstract = one("AB", "N2");
  r.venue = one("JO", "JF", "T2", "J2", "JA");
  r.note = all("N1").join("\n") || null;
  r.keywords = all("KW");
  return r;
}

/* ───────── BibTeX ───────── */

/** BibTeX を読む。@string・@comment・@preamble は飛ばす。題名の無い記録は外す */
export function parseBibtex(text: string): ImportRecord[] {
  const out: ImportRecord[] = [];
  const s = text.replace(/^﻿/, "");
  let i = 0;
  while (true) {
    const at = s.indexOf("@", i);
    if (at < 0) break;
    const m = s.slice(at).match(/^@\s*([a-zA-Z]+)\s*([{(])/);
    if (!m) {
      i = at + 1;
      continue;
    }
    const type = m[1].toLowerCase();
    const open = at + m[0].length - 1;
    const end = matching(s, open);
    if (end < 0) break;
    i = end + 1;
    if (type === "string" || type === "comment" || type === "preamble") continue;
    const body = s.slice(open + 1, end);
    const fields = bibFields(body);
    const title = fields.title ? latexToText(fields.title) : "";
    if (!title) continue;
    const r = empty(title);
    const names = (fields.author ? latexToText(fields.author) : "").split(/\s+and\s+/i).map((a) => displayName(a));
    r.moreAuthors = names.some((a) => a.toLowerCase() === "others");
    r.authors = names.filter((a) => a && a.toLowerCase() !== "others");
    r.year = yearOf(fields.year ?? fields.date);
    r.doi = fields.doi ? cleanDoi(fields.doi) : null;
    r.url = fields.url ? fields.url.trim() : null;
    const isArxiv = (fields.archiveprefix ?? fields.eprinttype ?? "").toLowerCase() === "arxiv";
    r.arxivId = (isArxiv && fields.eprint ? cleanArxivId(fields.eprint) : null) ?? (r.url ? cleanArxivId(r.url) : null);
    r.abstract = fields.abstract ? latexToText(fields.abstract) : null;
    const venue = fields.journal ?? fields.journaltitle ?? fields.booktitle;
    r.venue = venue ? latexToText(venue) : null;
    r.note = fields.note ? latexToText(fields.note) : null;
    r.pdf = fields.file ? bibFilePdf(fields.file) : null;
    r.keywords = (fields.keywords ? latexToText(fields.keywords) : "")
      .split(/[,;]/)
      .map((k) => k.trim())
      .filter(Boolean);
    out.push(r);
  }
  return out;
}

/** s[open] の括弧（{ か (）に対応する閉じ括弧の位置。無ければ -1 */
function matching(s: string, open: number): number {
  const close = s[open] === "(" ? ")" : "}";
  let depth = 0;
  let inQuote = false;
  for (let k = open; k < s.length; k++) {
    const c = s[k];
    if (c === "\\") {
      k++;
      continue;
    }
    if (c === '"' && depth === 1 && s[open] === "{") inQuote = !inQuote;
    if (inQuote) continue;
    if (c === "{" || (c === "(" && close === ")" && k === open)) depth++;
    else if (c === "}" || (c === ")" && close === ")" && depth === 1)) {
      depth--;
      if (depth === 0) return c === close ? k : -1;
    }
  }
  return -1;
}

/** 「キー, 名前 = {値}, 名前 = "値", 名前 = 2020」を読む（名前は小文字） */
function bibFields(body: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const comma = body.indexOf(",");
  let k = comma < 0 ? body.length : comma + 1;
  while (k < body.length) {
    const m = body.slice(k).match(/^\s*([a-zA-Z][\w-]*)\s*=\s*/);
    if (!m) {
      const next = body.indexOf(",", k);
      if (next < 0) break;
      k = next + 1;
      continue;
    }
    const name = m[1].toLowerCase();
    k += m[0].length;
    // 値は # でつないだ部品の並び
    let value = "";
    while (k < body.length) {
      const c = body[k];
      if (c === "{") {
        const end = braceEnd(body, k);
        value += body.slice(k + 1, end);
        k = end + 1;
      } else if (c === '"') {
        let end = k + 1;
        let depth = 0;
        for (; end < body.length; end++) {
          if (body[end] === "\\") {
            end++;
            continue;
          }
          if (body[end] === "{") depth++;
          else if (body[end] === "}") depth--;
          else if (body[end] === '"' && depth === 0) break;
        }
        value += body.slice(k + 1, end);
        k = end + 1;
      } else {
        const m2 = body.slice(k).match(/^[^,#}\s]+/);
        if (m2) {
          value += m2[0];
          k += m2[0].length;
        }
      }
      const rest = body.slice(k).match(/^\s*#\s*/);
      if (rest) {
        k += rest[0].length;
        continue;
      }
      break;
    }
    fields[name] = value.replace(/\s+/g, " ").trim();
    const next = body.slice(k).match(/^\s*,?/);
    k += next ? next[0].length : 1;
  }
  return fields;
}

function braceEnd(s: string, open: number): number {
  let depth = 0;
  for (let k = open; k < s.length; k++) {
    if (s[k] === "\\") {
      k++;
      continue;
    }
    if (s[k] === "{") depth++;
    else if (s[k] === "}" && --depth === 0) return k;
  }
  return s.length;
}

const ACCENTS: Record<string, Record<string, string>> = {
  '"': { a: "ä", o: "ö", u: "ü", e: "ë", i: "ï", A: "Ä", O: "Ö", U: "Ü" },
  "'": { a: "á", e: "é", i: "í", o: "ó", u: "ú", c: "ć", n: "ń", s: "ś", z: "ź", E: "É", A: "Á" },
  "`": { a: "à", e: "è", i: "ì", o: "ò", u: "ù", E: "È" },
  "^": { a: "â", e: "ê", i: "î", o: "ô", u: "û" },
  "~": { a: "ã", n: "ñ", o: "õ", N: "Ñ" },
  c: { c: "ç", C: "Ç", s: "ş" },
  v: { c: "č", s: "š", z: "ž", r: "ř", e: "ě", C: "Č", S: "Š", Z: "Ž" },
};

/** LaTeX の書き方を文字にする（アクセント・エスケープ・括弧・ダッシュ） */
export function latexToText(s: string): string {
  return s
    .replace(/\\([`'"^~cv])\s*\{?\\?([a-zA-Z])\}?/g, (m, acc: string, ch: string) => ACCENTS[acc]?.[ch] ?? ch)
    .replace(/\\ss\b\s*/g, "ß")
    .replace(/\\(?:o)\b\s*/g, "ø")
    .replace(/\\([&%$#_{}])/g, "$1")
    .replace(/\\textendash\b|---?/g, (m) => (m === "---" ? "—" : "–"))
    .replace(/\\[a-zA-Z]+\s*/g, "")
    .replace(/[{}]/g, "")
    .replace(/~/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

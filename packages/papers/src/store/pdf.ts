// 論文の PDF（docs/library-design.md §3）。
// - オープンアクセスの版：OpenAlex の場所（Paper.oaUrl）。arXiv の論文は arXiv の PDF
// - 手元の PDF：ファイルの場所を papers/library.json に書くだけで、コピーはしない（Zotero の「リンクしたファイル」と同じ）。
//   開くときは画面のサーバーが、結び付けたファイルだけを返す（app/app/pdf/route.ts）
// 手元の PDF を探すフォルダ（pdfFolder）を決めておくと、論文の題名・著者・年から候補を出す

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LIBRARY_JSON } from "../paths.js";
import type { Paper } from "../types.js";
import { parseArxivId } from "../validate/arxiv-id.js";
import { loadLibrary, saveLibrary, type LibraryFile } from "./collections.js";

/**
 * 貼られたファイルの場所を、絶対パスにそろえる。
 * 前後の引用符（Windows の「パスのコピー」）・file:// の URL・先頭の ~ を受け付ける
 */
export function expandPath(input: string, home = os.homedir()): string {
  let s = input.trim().replace(/^(["'])(.*)\1$/, "$2").trim();
  if (/^file:\/\//i.test(s)) {
    try {
      s = decodeURIComponent(new URL(s).pathname);
      // file:///C:/x.pdf → C:/x.pdf
      if (/^\/[a-zA-Z]:[\\/]/.test(s)) s = s.slice(1);
    } catch {
      // URL として読めなければそのまま
    }
  }
  if (s === "~" || s.startsWith("~/") || s.startsWith("~\\")) s = path.join(home, s.slice(1));
  return s;
}

const isAbsoluteAnyOs = (s: string) => path.isAbsolute(s) || /^[a-zA-Z]:[\\/]/.test(s) || s.startsWith("\\\\");

/** 手元の PDF のファイルか確かめて、絶対パスを返す。違えば理由を言って失敗する */
export function checkPdfFile(input: string): string {
  const p = expandPath(input);
  if (!p) throw new Error("PDF のファイルの場所を書いてください");
  if (!isAbsoluteAnyOs(p)) throw new Error("ファイルの場所は、/ や C:\\ から始まる全部の道のり（絶対パス）で書いてください");
  if (path.extname(p).toLowerCase() !== ".pdf") throw new Error("PDF のファイル（.pdf）を選んでください");
  let st: fs.Stats;
  try {
    st = fs.statSync(p);
  } catch {
    throw new Error(`ファイルが見つかりません：${p}`);
  }
  if (!st.isFile()) throw new Error(`ファイルではありません：${p}`);
  return path.resolve(p);
}

export function pdfOf(lib: LibraryFile, paperId: string): string | null {
  return lib.items[paperId]?.pdf ?? null;
}

/** 論文に手元の PDF を結び付ける。null・空で外す */
export function setPdf(paperId: string, input: string | null, file = LIBRARY_JSON): string | null {
  const pdf = input && input.trim() ? checkPdfFile(input) : null;
  const lib = loadLibrary(file);
  const cur = lib.items[paperId] ?? {};
  if (pdf) lib.items[paperId] = { ...cur, pdf };
  else {
    const { pdf: _drop, ...rest } = cur;
    lib.items[paperId] = rest;
  }
  saveLibrary(lib, file);
  return pdf;
}

/**
 * 取り込みのときに、RIS・BibTeX に書いてあった PDF を結び付ける。
 * ファイルがあるものだけ、まだ PDF を結び付けていない論文にだけ付ける。付けた数を返す
 */
export function linkPdfs(entries: { paperId: string; pdf: string | null }[], file = LIBRARY_JSON): number {
  const want = entries.filter((e) => e.pdf);
  if (!want.length) return 0;
  const lib = loadLibrary(file);
  let n = 0;
  for (const e of want) {
    if (lib.items[e.paperId]?.pdf) continue;
    let p: string;
    try {
      p = checkPdfFile(e.pdf!);
    } catch {
      continue;
    }
    lib.items[e.paperId] = { ...lib.items[e.paperId], pdf: p };
    n++;
  }
  if (n) saveLibrary(lib, file);
  return n;
}

/** 手元の PDF を探すフォルダを決める。null・空で外す */
export function setPdfFolder(input: string | null, file = LIBRARY_JSON): string | null {
  const lib = loadLibrary(file);
  if (!input || !input.trim()) {
    delete lib.pdfFolder;
    saveLibrary(lib, file);
    return null;
  }
  const p = expandPath(input);
  if (!isAbsoluteAnyOs(p)) throw new Error("フォルダの場所は、/ や C:\\ から始まる全部の道のり（絶対パス）で書いてください");
  let st: fs.Stats;
  try {
    st = fs.statSync(p);
  } catch {
    throw new Error(`フォルダが見つかりません：${p}`);
  }
  if (!st.isDirectory()) throw new Error(`フォルダではありません：${p}`);
  lib.pdfFolder = path.resolve(p);
  saveLibrary(lib, file);
  return lib.pdfFolder;
}

/** オープンアクセスで読める版の場所。arXiv の論文は arXiv の PDF */
export function openAccessPdf(p: Pick<Paper, "id" | "url" | "doi" | "oaUrl">): string | null {
  if (p.oaUrl) return p.oaUrl;
  const fromDoi = p.doi?.toLowerCase().match(/^10\.48550\/arxiv\.(.+)$/)?.[1] ?? null;
  const arxiv = parseArxivId(p.id, p.url)?.id ?? fromDoi;
  return arxiv ? `https://arxiv.org/pdf/${arxiv}` : null;
}

/* ───────── フォルダから候補を探す ───────── */

const MAX_DEPTH = 6;
const MAX_FILES = 20000;
const STOP = new Set(
  "the a an of and or in on for to with from by at as is are be its into via using use based study analysis effect effects between among toward towards new".split(" "),
);

/** 比べるための語（小文字・記号を外す・短い語と冠詞などを外す） */
export function words(s: string): string[] {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

/** フォルダの下の PDF を集める（隠しフォルダは見ない。深さと数に上限） */
export function listPdfFiles(folder: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > MAX_DEPTH || out.length >= MAX_FILES) return;
    let ents: fs.Dirent[];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      if (out.length >= MAX_FILES) return;
      if (e.name.startsWith(".")) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (e.isFile() && e.name.toLowerCase().endsWith(".pdf")) out.push(full);
    }
  };
  walk(folder, 0);
  return out;
}

export type PdfCandidate = { path: string; name: string; score: number };

/**
 * 論文に合いそうな PDF を、ファイル名と題名・筆頭著者・年の重なりで並べる。
 * Zotero の保存名（「著者 - 年 - 題名.pdf」）や、題名をそのまま名前にしたファイルを当てる
 */
export function rankPdfCandidates(
  files: string[],
  p: Pick<Paper, "title" | "authors" | "year">,
  limit = 8,
): PdfCandidate[] {
  const titleWords = [...new Set(words(p.title))];
  if (!titleWords.length) return [];
  const firstAuthor = (p.authors ?? "").split(",")[0]?.trim() ?? "";
  const surname = words(firstAuthor).at(-1) ?? null;
  const out: PdfCandidate[] = [];
  for (const f of files) {
    const name = path.basename(f);
    const fw = new Set(words(name.replace(/\.pdf$/i, "")));
    const hit = titleWords.filter((w) => fw.has(w)).length;
    // 題名の語の 4 割に届かなければ別の論文とみなす
    const ratio = hit / titleWords.length;
    if (ratio < 0.4) continue;
    let score = ratio * 10;
    if (surname && fw.has(surname)) score += 2;
    if (p.year && name.includes(String(p.year))) score += 1;
    out.push({ path: f, name, score: Math.round(score * 10) / 10 });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}

/** 決めたフォルダから、論文に合いそうな PDF を探す。フォルダが無ければ空 */
export function suggestPdfs(p: Pick<Paper, "title" | "authors" | "year">, file = LIBRARY_JSON): { folder: string | null; candidates: PdfCandidate[] } {
  const folder = loadLibrary(file).pdfFolder ?? null;
  if (!folder || !fs.existsSync(folder)) return { folder, candidates: [] };
  return { folder, candidates: rankPdfCandidates(listPdfFiles(folder), p) };
}

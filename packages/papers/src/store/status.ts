import fs from "node:fs";
import { writeFileAtomic } from "@research-desk/shared";
import { generateBibliography } from "../export/bibliography.js";
import { BIBLIOGRAPHY_MD, PAPERS_JSON, PAPERS_MANUAL_JSON } from "../paths.js";
import { loadPapersFile, savePapersFile } from "./merge.js";
import type { Paper, PaperStatus } from "../types.js";
import { normalizePaper } from "../types.js";

function saveManualFile(papers: Paper[]): void {
  writeFileAtomic(PAPERS_MANUAL_JSON, JSON.stringify({ updatedAt: new Date().toISOString(), papers }, null, 2) + "\n");
}

function syncManualIfPresent(paper: Paper): void {
  if (!fs.existsSync(PAPERS_MANUAL_JSON)) return;
  const manual = loadPapersFile(PAPERS_MANUAL_JSON);
  const idx = manual.papers.findIndex((p) => p.id === paper.id);
  if (idx === -1) return;
  // メモも写す。写さないと、次の収集で papers.manual.json の古いメモが被さって追記が消える
  manual.papers[idx] = { ...manual.papers[idx], status: paper.status, readAt: paper.readAt, memo: paper.memo };
  // 手で書いた形のまま保存する。normalizePaper を通すと、優先度・被引用数などの空の欄が全件に足され、
  // 手で書いていない欄まで「手で決めた値」として収集の結果に被さってしまう
  saveManualFile(manual.papers);
}

/**
 * 状態の変更とメモの追記を papers.json に書き戻し、bibliography.md を作り直す。
 * status を省くと状態は変えずにメモだけ足す（トリアージの「保留」で書いたメモなど）。
 */
export function updatePaper(id: string, change: { status?: PaperStatus; memo?: string }): Paper {
  const file = loadPapersFile(PAPERS_JSON);
  const idx = file.papers.findIndex((p) => p.id === id);
  if (idx === -1) throw new Error(`paper not found: ${id}`);

  const current = normalizePaper(file.papers[idx]);
  const status = change.status ?? current.status;
  const note = change.memo?.trim() ?? "";
  // 読了日は読了にした時点で付ける。読了のまま触ったときは元の日付を残し、読了から外したら消す
  const readAt =
    status !== "reviewed"
      ? null
      : current.status === "reviewed"
        ? (current.readAt ?? new Date().toISOString())
        : new Date().toISOString();

  const updated = normalizePaper({
    ...current,
    status,
    readAt,
    memo: note ? (current.memo ? `${current.memo}\n${note}` : note) : current.memo,
  });

  file.papers[idx] = updated;
  savePapersFile(PAPERS_JSON, file.papers);
  syncManualIfPresent(updated);

  const md = generateBibliography(file.papers.map((p) => normalizePaper(p)));
  fs.writeFileSync(BIBLIOGRAPHY_MD, md, "utf8");

  return updated;
}

/** 状態・読了日・メモの組。画面の「元に戻す」で、変更の前と後を受け渡す */
export type PaperSnapshot = { status: PaperStatus; readAt: string | null; memo: string | null };

/**
 * updatePaper で変えた論文を、変更の前（prev）にそのまま戻す（画面の「元に戻す」）。
 * 変更の後（after）から動いていたら（別のタブや Discord からの取り込みで書き換わったら）、上書きせずに断る。
 */
export function restorePaper(id: string, prev: PaperSnapshot, after: PaperSnapshot): Paper {
  const file = loadPapersFile(PAPERS_JSON);
  const idx = file.papers.findIndex((p) => p.id === id);
  if (idx === -1) throw new Error(`paper not found: ${id}`);

  const current = normalizePaper(file.papers[idx]);
  if (current.status !== after.status || (current.memo ?? null) !== (after.memo ?? null)) {
    throw new Error("ほかで書き換わったため戻せません");
  }
  const restored = normalizePaper({ ...current, status: prev.status, readAt: prev.readAt, memo: prev.memo });

  file.papers[idx] = restored;
  savePapersFile(PAPERS_JSON, file.papers);
  syncManualIfPresent(restored);

  const md = generateBibliography(file.papers.map((p) => normalizePaper(p)));
  fs.writeFileSync(BIBLIOGRAPHY_MD, md, "utf8");

  return restored;
}

export function setPaperStatus(id: string, status: PaperStatus): Paper {
  return updatePaper(id, { status });
}

export function togglePaperStatus(id: string): Paper {
  const file = loadPapersFile(PAPERS_JSON);
  const paper = file.papers.find((p) => p.id === id);
  if (!paper) throw new Error(`paper not found: ${id}`);
  const next: PaperStatus = paper.status === "reviewed" ? "new" : "reviewed";
  return setPaperStatus(id, next);
}

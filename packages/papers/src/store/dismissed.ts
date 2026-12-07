// 未処理のまま手元から外した論文の記録（research/papers/dismissed.json）。
// 候補は Discord に回し、手元には溜めない。ここに載った論文は収集し直しても取り込まない。
// DOI と正規化タイトルの両方で覚える（DOI の版違いや、片方の収集元に DOI が無い場合をすり抜けないように）。

import { DISMISSED_JSON } from "../paths.js";
import { doiKey, normalizeTitle } from "../filter/relevance.js";
import { readJsonFile, writeJsonFile } from "./merge.js";
import type { Paper } from "../types.js";

export type DismissedFile = { updatedAt: string; keys: string[] };

export function dismissKeys(p: Pick<Paper, "doi" | "title">): string[] {
  const keys: string[] = [];
  const dk = doiKey(p.doi);
  if (dk) keys.push(`doi:${dk}`);
  const tk = normalizeTitle(p.title);
  if (tk) keys.push(`title:${tk}`);
  return keys;
}

export function loadDismissed(file = DISMISSED_JSON): Set<string> {
  return new Set(readJsonFile<DismissedFile>(file, { updatedAt: "", keys: [] }).keys);
}

export function isDismissed(p: Pick<Paper, "doi" | "title">, dismissed: Set<string>): boolean {
  return dismissKeys(p).some((k) => dismissed.has(k));
}

/** 記録に足す。足した論文の本数を返す */
export function addDismissed(papers: Pick<Paper, "doi" | "title">[], file = DISMISSED_JSON): number {
  const keys = loadDismissed(file);
  const before = keys.size;
  for (const p of papers) for (const k of dismissKeys(p)) keys.add(k);
  writeJsonFile(file, { updatedAt: new Date().toISOString(), keys: [...keys].sort() } satisfies DismissedFile);
  return keys.size - before;
}

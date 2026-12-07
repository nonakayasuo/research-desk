import fs from "node:fs";
import path from "node:path";
import type { Paper, PapersFile } from "../types.js";
import { doiKey, normalizeTitle } from "../filter/relevance.js";

export function readJsonFile<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

export function writeJsonFile(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

export function paperKey(p: Paper): string {
  const dk = doiKey(p.doi);
  if (dk) return `doi:${dk}`;
  return `title:${normalizeTitle(p.title)}`;
}

export function dedupePapers(papers: Paper[]): Paper[] {
  const seen = new Map<string, Paper>();
  // DOI が違っても正規化タイトルが一致すれば同一論文とみなす。
  // Zenodo のバージョン違い DOI（...935 / ...936）は DOI キーではすり抜ける。
  const keyByTitle = new Map<string, string>();

  for (const p of papers) {
    const titleKey = normalizeTitle(p.title);
    const key = (titleKey && keyByTitle.get(titleKey)) || paperKey(p);
    if (titleKey) keyByTitle.set(titleKey, key);
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, p);
      continue;
    }
    // Prefer manual over auto; reviewed over new
    const rank = (x: Paper) =>
      (x.source === "manual" ? 4 : 0) + (x.status === "reviewed" ? 2 : 0);
    const winner = rank(p) > rank(existing) ? p : existing;
    const loser = winner === p ? existing : p;
    seen.set(key, {
      ...winner,
      status: winner.status === "reviewed" || loser.status === "reviewed" ? "reviewed" : winner.status,
      readAt: winner.readAt ?? loser.readAt,
      // 翻訳は課金して作ったものなので、勝者が未訳なら敗者のぶんを引き継ぐ
      abstractJa: winner.abstractJa ?? loser.abstractJa,
    });
  }
  return [...seen.values()];
}

export function mergePapers(manual: Paper[], existing: Paper[], incoming: Paper[]): Paper[] {
  const manualKeys = new Set(manual.map(paperKey));
  const manualByKey = new Map(manual.map((p) => [paperKey(p), p]));
  // 前回の papers.json。enrich 済みの掲載誌・被引用数などをここから引き継ぐ
  const previousByKey = new Map(existing.map((p) => [paperKey(p), p]));

  const preservedAuto = existing.filter(
    (p) => p.source !== "manual" && !manualKeys.has(paperKey(p)),
  );

  const merged = dedupePapers([...manual, ...preservedAuto, ...incoming]);

  // manual の値を被せ直す（memo・status・category の上書き）。
  // ただし manual 側が値を持たないフィールドでは上書きしない。
  // 以前は papers.manual.json に venue が無いだけで、取得済みの掲載誌が消えていた。
  return merged.map((p) => {
    const key = paperKey(p);
    const m = manualByKey.get(key);
    if (!m) return p;
    const set = Object.fromEntries(
      Object.entries(m).filter(([, v]) => v !== null && v !== undefined),
    ) as Partial<Paper>;
    return {
      ...(previousByKey.get(key) ?? p),
      ...set,
      source: "manual" as const,
      id: m.id,
    };
  });
}

export function loadPapersFile(filePath: string): PapersFile {
  return readJsonFile<PapersFile>(filePath, { updatedAt: "", papers: [] });
}

export function savePapersFile(filePath: string, papers: Paper[]): void {
  writeJsonFile(filePath, {
    updatedAt: new Date().toISOString(),
    papers,
  } satisfies PapersFile);
}

export function countNew(existing: Paper[], incoming: Paper[]): number {
  const keys = new Set(existing.map(paperKey));
  return incoming.filter((p) => !keys.has(paperKey(p))).length;
}

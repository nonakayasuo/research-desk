// 人がラベルを付ける標本を、保存済みのデータセット（v2）から無作為に取り出す。
// Jev が選んだ投稿で Jev を測ると循環になるので、抽出は乱数だけで決め、Jev の答えには一切依らない。
// 乱数の種を残すので、同じ条件なら同じ標本が取れる。隔離中（取り直せていない）の投稿は使わない

import { isQuarantined, type Dataset } from "../store/dataset.js";
import type { CodingSample, CodingSampleItem } from "../store/coding.js";
import { postKey } from "../types.js";

/** URL を除いた本文がこれより短い投稿は、判断の材料が無いので標本に入れない */
const MIN_TEXT_CHARS = 10;

/** 再現できる乱数（mulberry32） */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(xs: T[], rand: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const bareText = (text: string) => text.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();

/**
 * 標本の母集団。本文の無い投稿・短すぎる投稿と、同じ本文の重複（コピペ拡散）は除く。
 * 重複を残すと同じ文面に何度もラベルを付けることになり、一致度も正解率も水増しされる
 */
export function population(datasets: Dataset[], opts: { lang?: string | null } = {}): CodingSampleItem[] {
  const all = datasets
    .flatMap((ds) => ds.posts.filter((p) => !isQuarantined(p)).map((p) => ({ ds: ds.meta.id, p })))
    .sort((a, b) => postKey(a.p).localeCompare(postKey(b.p)) || a.ds.localeCompare(b.ds));
  const seenKey = new Set<string>();
  const seenText = new Set<string>();
  const out: CodingSampleItem[] = [];
  for (const { ds, p } of all) {
    const key = postKey(p);
    const bare = bareText(p.text ?? "");
    if (seenKey.has(key) || bare.length < MIN_TEXT_CHARS || seenText.has(bare)) continue;
    if (opts.lang && p.lang && p.lang !== opts.lang) continue;
    seenKey.add(key);
    seenText.add(bare);
    out.push({ key, datasetId: ds, platform: p.platform, kind: p.kind, url: p.url, text: p.text ?? "", textHash: p.textHash, createdAt: p.createdAt, authorId: p.authorId });
  }
  return out;
}

export type Draw = { at: string; seed: number; n: number; datasets: string[]; lang: string | null; population: number };

/** 標本を作る。既存の標本があれば、まだ入っていない投稿から n 件を足す（ラベル済みの分は崩さない） */
export function drawSample(
  datasets: Dataset[],
  opts: { codebook: string; n: number; seed: number; lang?: string | null; existing?: CodingSample | null; now?: Date },
): CodingSample {
  const now = (opts.now ?? new Date()).toISOString();
  const pop = population(datasets, { lang: opts.lang });
  const have = new Set(opts.existing?.items.map((i) => i.key) ?? []);
  const picked = shuffle(
    pop.filter((i) => !have.has(i.key)),
    seededRandom(opts.seed),
  ).slice(0, opts.n);
  const draw: Draw = { at: now, seed: opts.seed, n: picked.length, datasets: datasets.map((d) => d.meta.id).sort(), lang: opts.lang ?? null, population: pop.length };
  return {
    schemaVersion: 2,
    codebook: opts.codebook,
    createdAt: opts.existing?.createdAt ?? now,
    draws: [...(opts.existing?.draws ?? []), draw],
    items: [...(opts.existing?.items ?? []), ...picked],
  };
}

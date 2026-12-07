// コードブックの問いを Jev に当てる。判断材料は、人のラベル付けの画面と同じ前処理をした本文だけ。
// Jev（OpenRouter と、その先のモデル提供者）に本文を送るのは外部への提供として扱う（§8）：
// classify.external_send に入ったサービスの投稿だけを送り、送った先・項目・日時・件数を sends.jsonl に残す。
// 答えは jev.json に取っておき、「モデル・問い・本文のハッシュ・前処理」が同じなら呼び直さない

import { DECISIONS_URL, DEFAULT_MODEL, decide, type JevAnswer, type JevResponse } from "@research-desk/jev/client";
import type { SnsConfig } from "../config.js";
import type { CodingJev, CodingSampleItem } from "../store/coding.js";
import { withLock } from "../store/lock.js";
import { jevQuestionsHash, toJevQuestions } from "./codebook.js";
import { PREPROCESS, prepareText, type Codebook } from "./logic.js";
import { appendSend, jevMatches, loadJev, loadSample, saveJev, type JevKey } from "./store.js";

/** 答えを、人のラベルと同じ形（選択肢 id）と確信度に直す。確信度が返らない答えは null */
export function readAnswer(a: JevAnswer | undefined): { value: string; confidence: number | null; pYes: number | null } | null {
  if (!a) return null;
  if (a.type === "noul") return { value: a.noul >= 0.5 ? "yes" : "no", confidence: Math.max(a.noul, 1 - a.noul), pYes: a.noul };
  if (a.type === "choice") {
    const probs = a.probabilities ? Object.values(a.probabilities) : [];
    return { value: a.choice, confidence: a.confidence ?? (probs.length ? Math.max(...probs) : null), pYes: null };
  }
  return null;
}

export const jevKeyFor = (cb: Codebook, item: Pick<CodingSampleItem, "textHash">, model: string): JevKey => ({
  model,
  questionsHash: jevQuestionsHash(cb),
  textHash: item.textHash,
  preprocess: PREPROCESS,
});

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

export type RunOptions = {
  apiKey: string;
  model?: string;
  concurrency?: number;
  log?: (s: string) => void;
  /** テスト用（既定は Jev の decide） */
  ask?: (state: { text: string }, cb: Codebook, model: string) => Promise<{ response: JevResponse; ms: number }>;
  now?: () => Date;
};

export type RunResult = { asked: number; reused: number; notAllowed: number; failures: string[] };

export async function runJev(cb: Codebook, items: CodingSampleItem[], cfg: SnsConfig, opts: RunOptions): Promise<RunResult> {
  const model = opts.model ?? DEFAULT_MODEL;
  const log = opts.log ?? console.log;
  const now = opts.now ?? (() => new Date());
  const ask = opts.ask ?? ((state, c, m) => decide(state, toJevQuestions(c), { apiKey: opts.apiKey, model: m }));
  const allowed = new Set(cfg.classify.external_send);
  const sendable = items.filter((i) => allowed.has(i.platform));
  const notAllowed = items.length - sendable.length;
  if (notAllowed) log(`[classify] classify.external_send に無いサービスの ${notAllowed} 件は送りません`);

  const jev = loadJev(cb.id);
  const todo = sendable.filter((i) => !jevMatches(jev, jev.results[i.key], jevKeyFor(cb, i, model)));
  const reused = sendable.length - todo.length;
  log(`[classify] 取り置き ${reused} 件を再利用、${todo.length} 件を問い合わせ  model=${model}`);
  if (!todo.length) return { asked: 0, reused, notAllowed, failures: [] };

  // 送る前に記録する（途中で止まっても、送ったことは残る）
  const counts: Record<string, number> = {};
  for (const i of todo) counts[i.platform] = (counts[i.platform] ?? 0) + 1;
  await withLock(() => appendSend(cb.id, { at: now().toISOString(), destination: DECISIONS_URL, model, fields: ["text"], preprocess: PREPROCESS, counts }));

  const got = new Map<string, CodingJev["results"][string]>();
  const failures: string[] = [];
  let done = 0;
  await mapLimit(todo, opts.concurrency ?? 4, async (item) => {
    try {
      const { response, ms } = await ask({ text: prepareText(item.text) }, cb, model);
      got.set(item.key, { answers: response.answers, ms: Math.round(ms), cost: response.usage?.cost ?? null, ...jevKeyFor(cb, item, model), at: now().toISOString() });
    } catch (e) {
      failures.push(`${item.key}: ${(e as Error).message}`);
    }
    done++;
    if (done % 25 === 0 || done === todo.length) log(`[classify] ${done}/${todo.length}`);
  });

  // 全件失敗（キー違い・残高切れなど）なら保存しない
  if (failures.length === todo.length) throw new Error(`Jev への問い合わせが全件失敗しました（${failures.length} 件）。最初の失敗: ${failures[0]}`);

  await withLock(() => {
    // 問い合わせのあいだに消された投稿（削除の依頼・確かめ）の答えは保存しない。本文が変わったものも捨てる
    const sample = new Map((loadSample(cb.id)?.items ?? []).map((i) => [i.key, i]));
    const file = loadJev(cb.id);
    for (const [key, entry] of got) {
      const item = sample.get(key);
      if (item && item.textHash === entry.textHash) file.results[key] = entry;
    }
    file.updatedAt = now().toISOString();
    saveJev(file);
  });
  return { asked: todo.length, reused, notAllowed, failures };
}

// papers.json の要旨に日本語訳を付ける。翻訳済みのものは訳し直さない。

import { loadConfig } from "../config.js";
import { PAPERS_JSON } from "../paths.js";
import { loadPapersFile, savePapersKeepingEdits } from "../store/merge.js";
import type { Paper } from "../types.js";
import { normalizePaper } from "../types.js";
import { loadRootEnv } from "../env.js";
import { chatEndpoint, missingKeysMessage } from "@research-desk/shared/llm";
import { DEFAULT_MODEL, OutOfCreditsError, translateAbstract } from "./client.js";

export type TranslateOptions = {
  model?: string;
  limit?: number;
  concurrency?: number;
  dryRun?: boolean;
  /** 訳し直す。原文を直したときや、モデルを変えて品質を比べたいときに使う */
  fresh?: boolean;
};

export function needsTranslation(p: Paper, fresh = false): boolean {
  const hasAbstract = typeof p.abstract === "string" && p.abstract.trim() !== "";
  if (!hasAbstract) return false;
  return fresh || !p.abstractJa || p.abstractJa.trim() === "";
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

export async function runTranslate(opts: TranslateOptions = {}): Promise<void> {
  const config = loadConfig();
  const model = opts.model ?? config.translate?.model ?? DEFAULT_MODEL;
  const file = loadPapersFile(PAPERS_JSON);
  const papers = file.papers.map((p) => normalizePaper(p));

  let todo = papers.filter((p) => needsTranslation(p, opts.fresh));
  const withAbstract = papers.filter((p) => (p.abstract ?? "").trim() !== "").length;
  if (opts.limit) todo = todo.slice(0, opts.limit);

  const label = opts.fresh ? "訳し直し" : "未訳";
  console.log(
    `[translate] 要旨あり ${withAbstract} 件 / 全 ${papers.length} 件 · ${label} ${todo.length} 件を翻訳  model=${model}`,
  );
  if (todo.length === 0) {
    console.log("[translate] 訳すものがありません");
    return;
  }

  if (opts.dryRun) {
    console.log("[translate] --dry-run: 1 件目の送信内容（API は呼ばない）");
    console.log(JSON.stringify({ model, title: todo[0].title, abstract: (todo[0].abstract ?? "").slice(0, 400) }, null, 2));
    return;
  }

  loadRootEnv();
  const missing = missingKeysMessage(model);
  if (missing) throw new Error(missing);
  const endpoint = chatEndpoint(model);

  let done = 0;
  let translated = 0;
  let cost = 0;
  let outOfCredits = false;
  const failures: string[] = [];
  await mapLimit(todo, opts.concurrency ?? 4, async (p) => {
    // 残高切れと分かった時点で、残りを投げるのはやめる（どれも同じ理由で失敗する）
    if (outOfCredits) return;
    try {
      const r = await translateAbstract(p.abstract as string, { model, title: p.title, endpoint });
      p.abstractJa = r.text;
      translated++;
      cost += r.cost ?? 0;
    } catch (e) {
      if (e instanceof OutOfCreditsError) {
        outOfCredits = true;
        return;
      }
      failures.push(`${p.id}: ${(e as Error).message}`);
    }
    done++;
    if (done % 10 === 0 || done === todo.length) console.log(`[translate] ${done}/${todo.length}`);
  });

  // 1 件も訳せていないなら papers.json を無意味に書き換えない
  if (translated === 0) {
    if (outOfCredits) {
      throw new Error("OpenRouter の残高が足りず、1 件も翻訳できませんでした。https://openrouter.ai/settings/credits で追加してください");
    }
    throw new Error(`翻訳が全件失敗しました（${failures.length} 件）。最初の失敗: ${failures[0]}`);
  }

  // 和訳は状態・メモに触れないので、開始時の papers をそのまま比べる元にできる
  savePapersKeepingEdits(PAPERS_JSON, papers, papers);
  for (const f of failures.slice(0, 5)) console.warn(`[translate] 失敗 ${f}`);
  if (failures.length > 5) console.warn(`[translate] 失敗 ほか ${failures.length - 5} 件`);
  // Workers AI は応答に費用を載せない（Cloudflare の請求でまとめて見る）
  console.log(`[translate] ${translated} 件を保存${endpoint.provider === "openrouter" ? ` · 費用 $${cost.toFixed(4)}` : ""}`);
  if (outOfCredits) {
    const left = todo.length - translated - failures.length;
    console.log(
      `[translate] 残高が尽きたため ${left} 件を残して中断しました。` +
        "https://openrouter.ai/settings/credits で追加してから、もう一度実行すると続きから走ります",
    );
  }
}

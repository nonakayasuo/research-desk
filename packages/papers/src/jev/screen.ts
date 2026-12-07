// キーワード判定が落とした論文の標本に Jev を当て、「取りこぼしを拾えるか」を測る。
//
// jev-compare がキーワード判定を通った論文だけを見ているのに対し、こちらは通らなかった側を見る。
// Jev を救済（OR ゲート）として組み込む価値があるかは、この標本でしか判断できない。

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PAPERS_DIR } from "../paths.js";
import type { Paper } from "../types.js";
import { loadRejected, type RejectedPaper } from "../store/rejected.js";
import { DEFAULT_MODEL, decide, type JevResponse } from "@research-desk/jev/client";
import { loadRootEnv } from "../env.js";
import { jevQuestions, buildState, loadLabelOverrides, questionsHash, renderCoverageSection } from "./compare.js";
import { binaryMetrics, rocAuc } from "@research-desk/jev/metrics";

export const JEV_SCREEN_JSON = path.join(PAPERS_DIR, "jev-screen.json");
export const JEV_SCREEN_REPORT_MD = path.join(PAPERS_DIR, "jev-screen-report.md");

type Cached = { answers: JevResponse["answers"]; ms: number; cost: number | null };
type ScreenFile = { model: string; questionsHash: string; updatedAt: string; results: Record<string, Cached> };

export type ScreenRow = {
  paper: RejectedPaper;
  /** true = 本当は拾うべきだった（取りこぼし）、false = 落として正しかった、null = 未判断 */
  label: boolean | null;
  jev: { pRelevant: number; score: number; cost: number | null } | null;
};

export type ScreenOptions = { model?: string; limit?: number; concurrency?: number; dryRun?: boolean; fresh?: boolean };

function readStore(model: string, hash: string, fresh: boolean): ScreenFile {
  const empty: ScreenFile = { model, questionsHash: hash, updatedAt: new Date().toISOString(), results: {} };
  if (fresh || !fs.existsSync(JEV_SCREEN_JSON)) return empty;
  const data = JSON.parse(fs.readFileSync(JEV_SCREEN_JSON, "utf8")) as ScreenFile;
  if (data.model !== model || data.questionsHash !== hash) return empty;
  return data;
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

const pct = (v: number | null) => (v === null || Number.isNaN(v) ? "—" : `${Math.round(v * 100)}%`);
const num = (v: number | null, d = 2) => (v === null || v === undefined || Number.isNaN(v) ? "—" : v.toFixed(d));

export function renderScreenReport(rows: ScreenRow[], meta: { model: string; now?: Date }): string {
  const withJev = rows.filter((r): r is ScreenRow & { jev: NonNullable<ScreenRow["jev"]> } => r.jev !== null);
  const labeled = withJev.filter((r): r is typeof r & { label: boolean } => r.label !== null);
  const cost = withJev.map((r) => r.jev.cost ?? 0).reduce((a, b) => a + b, 0);
  const out: string[] = [];

  out.push("# キーワード判定が落とした論文に Jev を当てる", "");
  out.push(`生成: ${(meta.now ?? new Date()).toISOString().slice(0, 10)} · \`bun run papers:jev-screen\` · モデル \`${meta.model}\``, "");
  out.push("## これは何を測るものか", "");
  out.push(
    "収集器はキーワード判定で落とした論文をその場で捨てるため、取りこぼしがあったかを確かめられない。" +
      "ここでは落とした論文の標本に Jev を当て、**Jev を救済（OR ゲート）として組み込む価値があるか**を判断する。",
    "",
  );
  out.push(`- 標本: ${rows.length} 件（うち Jev の応答あり ${withJev.length} 件）`);
  out.push(`- 人手のラベル: ${labeled.length} 件（\`jev-labels.yaml\` に \`true\` = 拾うべきだった / \`false\` = 落として正しかった）`);
  out.push(`- 費用: $${cost.toFixed(5)}`, "");

  if (labeled.length === 0) {
    out.push("> **まだ判定できない。** 下の並びを上から見て、拾うべきだった論文に `jev-labels.yaml` で `true` を付けてほしい。", "");
    out.push("> 上位に取りこぼしが集まっているなら Jev は救済に使える。混ざっているだけなら使えない。", "");
  } else {
    const missed = labeled.filter((r) => r.label).length;
    out.push("## 取りこぼしと、Jev がそれを拾えるか", "");
    out.push(`ラベルを付けた ${labeled.length} 件のうち、**拾うべきだった論文は ${missed} 件**（${pct(missed / labeled.length)}）。`, "");
    out.push("| Jev の閾値 | 適合率 | 再現率 | F1 | TP/FP/TN/FN |");
    out.push("| --- | ---: | ---: | ---: | --- |");
    for (const t of [0.5, 0.6, 0.65, 0.7, 0.8]) {
      const m = binaryMetrics(labeled.map((r) => ({ label: r.label, predicted: r.jev.pRelevant >= t })));
      out.push(`| P ≥ ${t.toFixed(2)} | ${pct(m.precision)} | ${pct(m.recall)} | ${num(m.f1)} | ${m.tp}/${m.fp}/${m.tn}/${m.fn} |`);
    }
    const auc = rocAuc(labeled.map((r) => ({ label: r.label, score: r.jev.pRelevant })));
    out.push("", `AUC（並べ替えの良さ）: **${num(auc, 3)}**　0.5 は偶然と同じ。`, "");
    out.push(
      "> **読み方**: 救済に使うなら適合率が要る。閾値を上げても適合率が上がらないなら、Jev は取りこぼしを見分けられていない。",
      "",
    );
    out.push(...renderCoverageSection(labeled.map((r) => ({ label: r.label, p: r.jev.pRelevant }))));
  }

  out.push(`## Jev が拾うべきと答えた順（${withJev.length} 件）`, "");
  out.push("上から見て、拾うべきだったものに `jev-labels.yaml` で `true` を付ける。", "");
  out.push("| Jev P | Jev 段階 | キーワード | ラベル | id | タイトル |");
  out.push("| ---: | ---: | ---: | --- | --- | --- |");
  for (const r of [...withJev].sort((a, b) => b.jev.pRelevant - a.jev.pRelevant)) {
    const lab = r.label === null ? "—" : r.label ? "**拾うべき**" : "妥当";
    const title = r.paper.title.replace(/\|/g, "\\|").slice(0, 70);
    out.push(`| ${num(r.jev.pRelevant)} | ${num(r.jev.score)} | ${r.paper.relevanceScore} | ${lab} | \`${r.paper.id}\` | [${title}](${r.paper.url}) |`);
  }
  out.push("");
  return out.join("\n");
}

export async function runJevScreen(opts: ScreenOptions = {}): Promise<void> {
  const model = opts.model ?? DEFAULT_MODEL;
  const overrides = loadLabelOverrides();
  let sample = loadRejected().rejected;
  if (sample.length === 0) {
    throw new Error("却下の標本がありません。先に bun run papers:collect を実行してください（落とした論文が rejected-sample.json に貯まります）");
  }
  if (opts.limit) sample = sample.slice(0, opts.limit);

  const rows: ScreenRow[] = sample.map((paper) => ({ paper, label: overrides[paper.id] ?? null, jev: null }));
  console.log(`[jev-screen] 標本 ${rows.length} 件（人手ラベル ${rows.filter((r) => r.label !== null).length} 件）  model=${model}`);

  const questions = jevQuestions();
  if (opts.dryRun) {
    console.log("[jev-screen] --dry-run: 1 件目の送信内容（API は呼ばない）");
    console.log(JSON.stringify({ model, state: buildState(rows[0].paper as unknown as Paper), questions }, null, 2));
    return;
  }

  loadRootEnv();
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("OPENROUTER_API_KEY がありません。リポジトリ直下の .env か環境変数に設定してください（https://openrouter.ai/keys）");

  const store = readStore(model, questionsHash(questions), opts.fresh ?? false);
  const todo = rows.filter((r) => !store.results[r.paper.id]);
  console.log(`[jev-screen] 取り置き ${rows.length - todo.length} 件を再利用、${todo.length} 件を問い合わせ`);

  let done = 0;
  const failures: string[] = [];
  await mapLimit(todo, opts.concurrency ?? 4, async (r) => {
    try {
      const { response, ms } = await decide(buildState(r.paper as unknown as Paper), questions, { apiKey, model });
      store.results[r.paper.id] = { answers: response.answers, ms: Math.round(ms), cost: response.usage?.cost ?? null };
    } catch (e) {
      failures.push(`${r.paper.id}: ${(e as Error).message}`);
    }
    done++;
    if (done % 25 === 0 || done === todo.length) console.log(`[jev-screen] ${done}/${todo.length}`);
  });

  if (todo.length > 0 && failures.length === todo.length) {
    throw new Error(`Jev への問い合わせが全件失敗しました（${failures.length} 件）。最初の失敗: ${failures[0]}`);
  }
  store.updatedAt = new Date().toISOString();
  fs.writeFileSync(JEV_SCREEN_JSON, `${JSON.stringify(store, null, 2)}\n`);

  for (const r of rows) {
    const c = store.results[r.paper.id];
    const rel = c?.answers.relevant;
    const sc = c?.answers.relevance;
    r.jev = rel?.type === "noul" && sc?.type === "score" ? { pRelevant: rel.noul, score: sc.score, cost: c.cost } : null;
  }
  fs.writeFileSync(JEV_SCREEN_REPORT_MD, renderScreenReport(rows, { model }));
  for (const f of failures) console.warn(`[jev-screen] 失敗 ${f}`);
  console.log(`[jev-screen] レポート: ${path.relative(process.cwd(), JEV_SCREEN_REPORT_MD)}`);
}

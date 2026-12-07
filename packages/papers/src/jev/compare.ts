// 収集時の関連度判定（filter/relevance.ts のキーワード判定）と Jev の判定を、同じ論文で比べる。
// 正解は自分の判断: 読んだ・読むと決めた（reviewed / queued）＝関連あり、却下（rejected）＝関連なし。
// 未判断（new）は正解が無いので、jev-labels.yaml で手でつけたものだけ採点に入れる。
// 手動登録（source: manual）は投稿規定などの引用文献も reviewed になっており、主題の関連とは別物なので、
// jev-labels.yaml に書いたものだけを対象にする。
// Jev の返りは research/papers/jev-compare.json に取っておき、同じモデル・同じ問いなら再実行で呼び直さない。

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { loadConfig } from "../config.js";
import { scoreRelevance } from "../filter/relevance.js";
import { JEV_LABELS_YAML, PAPERS_DIR, PAPERS_JSON } from "../paths.js";
import { loadPapersFile } from "../store/merge.js";
import type { CollectorConfig, Paper } from "../types.js";
import { normalizePaper } from "../types.js";
import { DEFAULT_MODEL, decide, type JevQuestion, type JevResponse } from "@research-desk/jev/client";
import { loadRootEnv } from "../env.js";
import {
  binaryMetrics,
  brierScore,
  coverageAtAccuracy,
  expectedCalibrationError,
  rocAuc,
  type BinaryMetrics,
  type ProbPair,
} from "@research-desk/jev/metrics";

export const JEV_RESULTS_JSON = path.join(PAPERS_DIR, "jev-compare.json");
export const JEV_REPORT_MD = path.join(PAPERS_DIR, "jev-compare-report.md");

/** 要旨が長すぎると入力トークンが増えるだけなので切る（判断に要る情報は冒頭にある） */
const ABSTRACT_MAX_CHARS = 2500;
const NOUL_THRESHOLD = 0.5;
/** score の段階のうち、この位置以上を「関連あり」とみなす（Related 以上） */
const SCORE_THRESHOLD = 2;
/** 4 段階の既定値。papers.yaml の jev.levels で変えられる */
const DEFAULT_LEVELS = [
  "Unrelated to the research topic",
  "Tangential: shares a keyword with the topic but studies something else",
  "Related: covers part of the research topic",
  "Core: directly about the research topic",
];

/**
 * Jev に送る問い。papers.yaml の jev に書いたものを使い、無ければ topic から作る。
 * 問いの文面を変えると取り置き（jev-*.json）は作り直しになる（questionsHash が変わる）
 */
export function jevQuestions(config: CollectorConfig = loadConfig()): Record<string, JevQuestion> {
  const topic = config.topic?.trim();
  const relevant = config.jev?.relevant ?? (topic ? `Is this paper worth reading for research on ${topic}?` : null);
  const relevance = config.jev?.relevance ?? (topic ? `How relevant is this paper to research on ${topic}?` : null);
  if (!relevant || !relevance) {
    throw new Error("Jev に送る問いがありません。papers.yaml に topic（研究テーマを英語で 1〜2 文）か jev.relevant・jev.relevance を書いてください");
  }
  const levels = config.jev?.levels ?? DEFAULT_LEVELS;
  // 報告は 0〜3 の 4 段階で 2 以上を「関連あり」とみなす。段階の数を変えると判定がずれるので 4 つに限る
  if (levels.length !== DEFAULT_LEVELS.length) {
    throw new Error(`papers.yaml の jev.levels は ${DEFAULT_LEVELS.length} 段階（関係なし → 中心）で書いてください（いま ${levels.length} 段階）`);
  }
  return {
    relevant: { type: "noul", instructions: relevant },
    relevance: { type: "score", instructions: relevance, criteria: levels },
  };
}

export type Label = boolean | null;

export type CompareRow = {
  paper: Paper;
  label: Label;
  labelSource: "status" | "manual" | null;
  lang: "ja" | "en";
  baseline: { score: number; passed: boolean };
  jev: { pRelevant: number; score: number; ms: number; cost: number | null } | null;
};

type CachedResult = { answers: JevResponse["answers"]; ms: number; cost: number | null; servedModel: string | null };
type ResultsFile = { model: string; questionsHash: string; updatedAt: string; results: Record<string, CachedResult> };

export function questionsHash(questions: Record<string, JevQuestion>): string {
  return crypto.createHash("sha256").update(JSON.stringify(questions)).digest("hex").slice(0, 12);
}

export function labelFromStatus(status: Paper["status"]): Label {
  if (status === "reviewed" || status === "queued") return true;
  if (status === "rejected") return false;
  return null;
}

export function loadLabelOverrides(file = JEV_LABELS_YAML): Record<string, boolean> {
  if (!fs.existsSync(file)) return {};
  const data = yaml.load(fs.readFileSync(file, "utf8")) as { labels?: Record<string, unknown> } | null;
  const out: Record<string, boolean> = {};
  for (const [id, v] of Object.entries(data?.labels ?? {})) {
    if (typeof v === "boolean") out[id] = v;
  }
  return out;
}

export function detectLang(text: string): "ja" | "en" {
  return /[぀-ヿ一-鿿]/.test(text) ? "ja" : "en";
}

/** Jev に渡す判断材料。カテゴリは収集クエリ由来でキーワード判定の答えを漏らすので渡さない */
export function buildState(p: Paper): { title: string; abstract: string | null } {
  const abstract = p.abstract ? p.abstract.slice(0, ABSTRACT_MAX_CHARS) : null;
  return { title: p.title, abstract };
}

function readResults(model: string, hash: string, fresh: boolean): ResultsFile {
  const empty: ResultsFile = { model, questionsHash: hash, updatedAt: new Date().toISOString(), results: {} };
  if (fresh || !fs.existsSync(JEV_RESULTS_JSON)) return empty;
  const data = JSON.parse(fs.readFileSync(JEV_RESULTS_JSON, "utf8")) as ResultsFile;
  // モデルか問いが変わったら、前の返りは比べる相手にならないので捨てる
  if (data.model !== model || data.questionsHash !== hash) return empty;
  return data;
}

function toJev(r: CachedResult): CompareRow["jev"] {
  const rel = r.answers.relevant;
  const sc = r.answers.relevance;
  if (rel?.type !== "noul" || sc?.type !== "score") return null;
  return { pRelevant: rel.noul, score: sc.score, ms: r.ms, cost: r.cost };
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T, i: number) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  });
  await Promise.all(workers);
}

export type CompareOptions = {
  model?: string;
  /** 未判断（new）の論文も Jev に掛けて、読む候補の並びとしてレポートに載せる */
  includeUnlabeled?: boolean;
  limit?: number;
  concurrency?: number;
  dryRun?: boolean;
  fresh?: boolean;
};

export async function runJevCompare(opts: CompareOptions = {}): Promise<void> {
  const model = opts.model ?? DEFAULT_MODEL;
  const config = loadConfig();
  const overrides = loadLabelOverrides();
  const papers = loadPapersFile(PAPERS_JSON).papers.map((p) => normalizePaper(p));

  let rows: CompareRow[] = papers.map((paper) => {
    const manual = overrides[paper.id];
    const label = manual ?? labelFromStatus(paper.status);
    const rel = scoreRelevance(paper.category, paper.title, paper.abstract, config.limits.min_relevance_score, config.categories?.[paper.category]?.relevance);
    return {
      paper,
      label,
      labelSource: manual !== undefined ? "manual" : label === null ? null : "status",
      lang: detectLang(`${paper.title} ${paper.abstract ?? ""}`),
      baseline: { score: rel.score, passed: rel.passed },
      jev: null,
    };
  });
  rows = rows.filter((r) => r.labelSource === "manual" || (r.paper.source !== "manual" && (r.label !== null || opts.includeUnlabeled)));
  if (opts.limit) rows = rows.slice(0, opts.limit);

  const labeled = rows.filter((r) => r.label !== null);
  console.log(
    `[jev] 対象 ${rows.length} 件（正解あり ${labeled.length}: 関連 ${labeled.filter((r) => r.label).length} / ` +
      `無関係 ${labeled.filter((r) => !r.label).length}、未判断 ${rows.length - labeled.length}）  model=${model}`,
  );

  const questions = jevQuestions(config);
  if (opts.dryRun) {
    const sample = rows[0];
    if (sample) {
      console.log("[jev] --dry-run: 1 件目の送信内容（API は呼ばない）");
      console.log(JSON.stringify({ model, state: buildState(sample.paper), questions }, null, 2));
    }
    return;
  }

  loadRootEnv();
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error("OPENROUTER_API_KEY がありません。リポジトリ直下の .env か環境変数に設定してください（https://openrouter.ai/keys）");
  }

  const store = readResults(model, questionsHash(questions), opts.fresh ?? false);
  const todo = rows.filter((r) => !store.results[r.paper.id]);
  console.log(`[jev] 取り置き ${rows.length - todo.length} 件を再利用、${todo.length} 件を問い合わせ`);

  let done = 0;
  const failures: string[] = [];
  await mapLimit(todo, opts.concurrency ?? 4, async (r) => {
    try {
      const { response, ms } = await decide(buildState(r.paper), questions, { apiKey, model });
      store.results[r.paper.id] = {
        answers: response.answers,
        ms: Math.round(ms),
        cost: response.usage?.cost ?? null,
        servedModel: response.model ?? null,
      };
    } catch (e) {
      failures.push(`${r.paper.id}: ${(e as Error).message}`);
    }
    done++;
    if (done % 10 === 0 || done === todo.length) console.log(`[jev] ${done}/${todo.length}`);
  });

  // 全件失敗（キー違い・通信不可など）で空のレポートを上書きしない
  if (todo.length > 0 && failures.length === todo.length) {
    throw new Error(`Jev への問い合わせが全件失敗しました（${failures.length} 件）。最初の失敗: ${failures[0]}`);
  }
  store.updatedAt = new Date().toISOString();
  fs.writeFileSync(JEV_RESULTS_JSON, `${JSON.stringify(store, null, 2)}\n`);

  for (const r of rows) {
    const cached = store.results[r.paper.id];
    r.jev = cached ? toJev(cached) : null;
  }
  const servedModels = [...new Set(Object.values(store.results).map((r) => r.servedModel).filter(Boolean))] as string[];

  fs.writeFileSync(JEV_REPORT_MD, renderReport(rows, { model, servedModels, failures }));
  for (const f of failures) console.warn(`[jev] 失敗 ${f}`);
  console.log(`[jev] レポート: ${path.relative(process.cwd(), JEV_REPORT_MD)}`);
}

// ---- レポート ----

const pct = (v: number | null): string => (v === null ? "—" : `${(v * 100).toFixed(0)}%`);
const num = (v: number | null, d = 2): string => (v === null ? "—" : v.toFixed(d));
const esc = (s: string): string => s.replace(/\|/g, "\\|").replace(/\s+/g, " ");
const short = (s: string, n = 70): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** 目標正解率。後から直せる判断は 90%、取り消しにくい判断は 99% が目安（gotalab の資料より） */
const COVERAGE_TARGETS = [0.9, 0.95, 0.99];

/**
 * 「どれだけ人の確認なしで任せられるか」の節。正解率や F1 は全件に答えさせたときの数字で、
 * 確信度の高いものだけ任せる使い方の良し悪しはここでしか分からない
 */
export function renderCoverageSection(pairs: ProbPair[]): string[] {
  const out: string[] = [];
  out.push("## 任せられる割合（カバレッジ）", "");
  out.push(
    "Jev `relevant` の確信度 max(P, 1−P) が高い順に任せていき、任せた分の正解率が目標を保てる最大の割合。残りは人がトリアージする。",
    "",
  );
  out.push("| 目標正解率 | 任せられる割合 | 件数 | 任せた分の正解率 | 境目の確信度 |", "| ---: | ---: | ---: | ---: | ---: |");
  for (const t of COVERAGE_TARGETS) {
    const c = coverageAtAccuracy(pairs, t);
    out.push(`| ${pct(t)} | **${pct(c.coverage)}** | ${c.k}/${c.n} | ${pct(c.accuracy)} | ${num(c.minConfidence)} |`);
  }
  out.push("");
  out.push(`確率の当てになり具合: Brier ${num(brierScore(pairs), 3)}（常に 0.5 と答えると 0.250）· ECE ${num(expectedCalibrationError(pairs), 3)}（0 に近いほど P をそのまま信じてよい）`, "");
  out.push(
    "> **読み方**: 任せられる割合が 0% に近いなら、Jev の確信度は「当たりそうな論文」を選べていない。" +
      "業務に入れる目安は、資料では目標 95% で 9 割前後。件数が少ないうちは 1 件の取り違えで大きく動く。",
    "",
  );
  return out;
}

function metricsRow(name: string, m: BinaryMetrics, auc: number | null): string {
  return `| ${name} | ${m.n} | ${pct(m.accuracy)} | ${pct(m.precision)} | ${pct(m.recall)} | ${num(m.f1)} | ${num(auc)} | ${m.tp}/${m.fp}/${m.tn}/${m.fn} |`;
}

export function renderReport(
  rows: CompareRow[],
  meta: { model: string; servedModels: string[]; failures: string[]; now?: Date },
): string {
  const scored = rows.filter((r): r is CompareRow & { label: boolean; jev: NonNullable<CompareRow["jev"]> } => r.label !== null && r.jev !== null);
  const jevNoul = (r: (typeof scored)[number]) => r.jev.pRelevant >= NOUL_THRESHOLD;
  const jevScore = (r: (typeof scored)[number]) => r.jev.score >= SCORE_THRESHOLD;

  const baseM = binaryMetrics(scored.map((r) => ({ label: r.label, predicted: r.baseline.passed })));
  const noulM = binaryMetrics(scored.map((r) => ({ label: r.label, predicted: jevNoul(r) })));
  const scoreM = binaryMetrics(scored.map((r) => ({ label: r.label, predicted: jevScore(r) })));
  const baseAuc = rocAuc(scored.map((r) => ({ label: r.label, score: r.baseline.score })));
  const noulAuc = rocAuc(scored.map((r) => ({ label: r.label, score: r.jev.pRelevant })));
  const scoreAuc = rocAuc(scored.map((r) => ({ label: r.label, score: r.jev.score })));
  // 正例が多い集合では F1 は「全件通す」だけで高く出る。読み手が騙されないよう基準線を並べる
  const trivialM = binaryMetrics(scored.map((r) => ({ label: r.label, predicted: true })));

  const withJev = rows.filter((r) => r.jev);
  const costs = withJev.map((r) => r.jev!.cost).filter((c): c is number => c !== null);
  const ms = withJev.map((r) => r.jev!.ms);
  const date = (meta.now ?? new Date()).toISOString().slice(0, 10);

  const out: string[] = [];
  out.push("# 論文の関連度判定: キーワード判定 vs Jev", "");
  out.push(`生成: ${date} · \`bun run papers:jev-compare\` · 取り置き: [jev-compare.json](./jev-compare.json)`, "");
  out.push("## 条件", "");
  out.push(`- モデル: \`${meta.model}\`${meta.servedModels.length ? `（実際に応答した版: ${meta.servedModels.map((m) => `\`${m}\``).join(", ")}）` : ""}`);
  out.push(`- 採点した論文: ${scored.length} 件（関連あり ${scored.filter((r) => r.label).length} / 関連なし ${scored.filter((r) => !r.label).length}）`);
  out.push("- 正解: 自動収集した論文の `reviewed`・`queued` ＝関連あり、`rejected` ＝関連なし。`jev-labels.yaml` の手付けラベルが優先（手動登録の文献はそこに書いたものだけ）");
  out.push(`- Jev の判定: \`relevant\`（はい／いいえ）は P ≥ ${NOUL_THRESHOLD}、\`relevance\`（4 段階）は ${SCORE_THRESHOLD}（Related）以上を関連ありとみなす`);
  out.push(`- 費用: 合計 $${costs.reduce((a, b) => a + b, 0).toFixed(5)}（${costs.length} 回）· 応答時間の中央値 ${num(median(ms), 0)} ms`);
  if (meta.failures.length) out.push(`- 失敗: ${meta.failures.length} 件（下の「失敗」を参照）`);
  out.push("");

  out.push("## 指標", "");
  out.push("| 判定 | 件数 | 正解率 | 適合率 | 再現率 | F1 | AUC | TP/FP/TN/FN |");
  out.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
  out.push(metricsRow("キーワード判定（現行）", baseM, baseAuc));
  out.push(metricsRow("Jev `relevant`（はい／いいえ）", noulM, noulAuc));
  out.push(metricsRow("Jev `relevance`（4 段階）", scoreM, scoreAuc));
  out.push(metricsRow("**（基準線）全件「関連あり」と答えるだけ**", trivialM, null));
  out.push("");
  out.push(
    "> **読み方の注意**: ここにある論文はどれも収集時にキーワード判定を通ったもの。キーワード判定で落ちた論文は保存されないので、" +
      "その取りこぼしはこの比較では測れない（キーワード判定に有利に働く）。キーワード判定が「無関係」と答えているのは、収集後に判定ルールが厳しくなった分。" +
      "差を見るなら AUC（並べ替えの良さ）と、下の「食い違い」の中身を優先する。件数が少ないので数ポイントの差は誤差の範囲。\n>\n" +
      "> **F1 の読み方**: 採点集合は関連ありが多いため、F1 は「全件関連あり」と答えるだけの基準線でも高く出る。" +
      "判定が基準線の F1 を超えているか、TN（正しく落とせた件数）が 0 でないかを必ず確認すること。",
    "",
  );

  out.push(...renderCoverageSection(scored.map((r) => ({ label: r.label, p: r.jev.pRelevant }))));

  const langs = (["ja", "en"] as const).map((lang) => {
    const sub = scored.filter((r) => r.lang === lang);
    return { lang, m: binaryMetrics(sub.map((r) => ({ label: r.label, predicted: jevNoul(r) }))) };
  });
  out.push("## 言語別（Jev `relevant`）", "");
  out.push("| 言語 | 件数 | 正解率 | 再現率 |", "| --- | ---: | ---: | ---: |");
  for (const { lang, m } of langs) out.push(`| ${lang === "ja" ? "日本語" : "英語"} | ${m.n} | ${pct(m.accuracy)} | ${pct(m.recall)} |`);
  out.push("");
  if (langs[0].m.n < 10) {
    out.push("> 日本語の論文は数件しか無いので、日本語での精度はここからは判断できない。確かめるには日本語の論文を `jev-labels.yaml` に足す。", "");
  }

  const disagree = scored.filter((r) => r.baseline.passed !== jevNoul(r));
  out.push(`## 食い違い（${disagree.length} 件）`, "");
  out.push("キーワード判定と Jev で答えが分かれた論文。どちらが正しかったかが比較の中身になる。", "");
  if (disagree.length) {
    out.push("| 正解 | キーワード | Jev P | Jev 段階 | タイトル |", "| --- | --- | ---: | ---: | --- |");
    for (const r of disagree.sort((a, b) => b.jev.pRelevant - a.jev.pRelevant)) {
      out.push(`| ${r.label ? "関連" : "無関係"} | ${r.baseline.passed ? "関連" : "無関係"}（${r.baseline.score}） | ${num(r.jev.pRelevant)} | ${num(r.jev.score)} | [${esc(short(r.paper.title))}](${r.paper.url}) |`);
    }
    out.push("");
  }

  const misses = scored
    .filter((r) => r.label !== jevNoul(r))
    .sort((a, b) => Math.abs(b.jev.pRelevant - 0.5) - Math.abs(a.jev.pRelevant - 0.5));
  out.push(`## Jev の取り違え（${misses.length} 件、自信の強い順）`, "");
  if (misses.length) {
    out.push("| 正解 | Jev P | Jev 段階 | 状態 | タイトル |", "| --- | ---: | ---: | --- | --- |");
    for (const r of misses) {
      out.push(`| ${r.label ? "関連" : "無関係"} | ${num(r.jev.pRelevant)} | ${num(r.jev.score)} | ${r.paper.status}${r.labelSource === "manual" ? "（手付け）" : ""} | [${esc(short(r.paper.title))}](${r.paper.url}) |`);
    }
    out.push("");
  } else {
    out.push("なし", "");
  }

  const unlabeled = rows.filter((r) => r.label === null && r.jev).sort((a, b) => b.jev!.pRelevant - a.jev!.pRelevant);
  if (unlabeled.length) {
    out.push(`## 未判断の論文を Jev で並べた順（${unlabeled.length} 件）`, "");
    out.push("トリアージの参考に。判断したら `jev-labels.yaml` に書くと次回から採点に入る。", "");
    out.push("| Jev P | Jev 段階 | キーワード | id | タイトル |", "| ---: | ---: | --- | --- | --- |");
    for (const r of unlabeled) {
      out.push(`| ${num(r.jev!.pRelevant)} | ${num(r.jev!.score)} | ${r.baseline.score} | \`${r.paper.id}\` | [${esc(short(r.paper.title))}](${r.paper.url}) |`);
    }
    out.push("");
  }

  if (meta.failures.length) {
    out.push("## 失敗", "", ...meta.failures.map((f) => `- ${esc(f)}`), "");
  }
  return `${out.join("\n")}\n`;
}

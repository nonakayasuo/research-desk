// 人のラベルを正解に、Jev の分類を採点する（report.md。内部用：本文の抜粋と投稿へのリンクを含む）。
// 研究で使えるかを決めるのは次の 3 つ:
//   1. 任せられる割合（カバレッジ）— 確信度の高いものだけ任せたとき、目標正解率を保てる割合
//   2. 割合の推定のずれ — 研究で欲しいのは個々の正誤より「論点の構成比」なので、人と Jev の構成比を並べる
//   3. 時期ごとの正解率 — 時期で誤り方が変わると、起きていない論点の移行が測れてしまう
// コーダーが 2 人以上いれば、人どうしの一致度（Krippendorff の α）も出す。
//
// 使うのは「今のコードブックの定義・今の本文・今の前処理」で付けたラベルと、同じ条件の Jev の答えだけ（§9）。
// 版の違うラベルは黙って混ぜず、外した件数と理由を書き、付け直しの対象として出す。

import { brierScore, coverageByConfidence, expectedCalibrationError, rocAuc } from "@research-desk/jev/metrics";
import type { JevAnswer } from "@research-desk/jev/client";
import type { CodingDrafts, CodingJev, CodingLabel, CodingLabels, CodingSample, CodingSampleItem } from "../store/coding.js";
import { questionHashes } from "./codebook.js";
import { optionIds, optionLabel, PREPROCESS, type Codebook, type CodebookQuestion } from "./logic.js";
import { jevKeyFor, readAnswer } from "./run.js";
import { jevMatches, staleReason, type SendRecord, type StaleReason } from "./store.js";

const COVERAGE_TARGETS = [0.9, 0.95, 0.99];

const pct = (v: number | null | undefined) => (v === null || v === undefined || Number.isNaN(v) ? "—" : `${Math.round(v * 100)}%`);
const num = (v: number | null | undefined, d = 2) => (v === null || v === undefined || Number.isNaN(v) ? "—" : v.toFixed(d));
const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ");
const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const STALE_LABEL: Record<StaleReason, string> = { v1: "v1 から移した（版が分からない）", text: "本文が変わった", preprocess: "前処理が違う", definition: "問いの定義が変わった" };

/**
 * Krippendorff の α（名義尺度）。units は投稿ごとの、コーダーたちが付けた値の並び。
 * 値が 2 つ以上ある投稿だけを使う。全員が同じ 1 種類の値しか使っていなければ求まらないので null
 */
export function krippendorffAlphaNominal(units: string[][]): number | null {
  const pairable = units.filter((u) => u.length >= 2);
  const o = new Map<string, number>();
  const nc = new Map<string, number>();
  let n = 0;
  for (const u of pairable) {
    const m = u.length;
    for (let i = 0; i < m; i++) {
      for (let j = 0; j < m; j++) {
        if (i === j) continue;
        const k = `${u[i]}\u0000${u[j]}`;
        o.set(k, (o.get(k) ?? 0) + 1 / (m - 1));
      }
      nc.set(u[i], (nc.get(u[i]) ?? 0) + 1);
      n++;
    }
  }
  if (n < 2) return null;
  let disagreeObs = 0;
  for (const [k, w] of o) {
    const [c, d] = k.split("\u0000");
    if (c !== d) disagreeObs += w;
  }
  let disagreeExp = 0;
  const counts = [...nc.values()];
  const total = counts.reduce((a, b) => a + b, 0);
  for (const c of counts) disagreeExp += c * (total - c);
  if (disagreeExp === 0) return null;
  return 1 - ((n - 1) * disagreeObs) / disagreeExp;
}

/** if_no で答えが自動で決まる問いの、元になる問い。対象外の投稿まで採点すると正解率が水増しされるので、人が「はい」と答えた投稿だけを採点する */
export function gateOf(cb: Codebook, qid: string): string | null {
  for (const [gid, g] of Object.entries(cb.questions)) if (g.type === "noul" && g.if_no && qid in g.if_no) return gid;
  return null;
}

export type ReportInput = {
  cb: Codebook;
  sample: CodingSample;
  labels: CodingLabels;
  jev: CodingJev;
  drafts: CodingDrafts | null;
  sends: SendRecord[];
  coder: string;
  model: string;
  includeV1?: boolean;
  now?: Date;
};

type Scored = { item: CodingSampleItem; human: string; jev: string; confidence: number | null; pYes: number | null };

/** 問い 1 つについて、今の条件で使える人の答え（主コーダー）。使えないものは理由ごとに数える */
export function usableAnswers(input: ReportInput, coder: string, qid: string): { answers: Map<string, string>; stale: Map<StaleReason, string[]> } {
  const hashes = questionHashes(input.cb);
  const mine = input.labels.coders[coder] ?? {};
  const answers = new Map<string, string>();
  const stale = new Map<StaleReason, string[]>();
  for (const item of input.sample.items) {
    const l: CodingLabel | undefined = mine[item.key];
    const v = l?.answers[qid];
    if (!l || !v) continue;
    const why = staleReason(l, qid, item, hashes, { includeV1: input.includeV1 });
    if (why) stale.set(why, [...(stale.get(why) ?? []), item.key]);
    else answers.set(item.key, v);
  }
  return { answers, stale };
}

export function scoreQuestion(input: ReportInput, qid: string): Scored[] {
  const gate = gateOf(input.cb, qid);
  const human = usableAnswers(input, input.coder, qid).answers;
  const gateAnswers = gate ? usableAnswers(input, input.coder, gate).answers : null;
  const out: Scored[] = [];
  for (const item of input.sample.items) {
    if (gateAnswers && gateAnswers.get(item.key) !== "yes") continue;
    const h = human.get(item.key);
    const e = input.jev.results[item.key];
    if (!h || !jevMatches(input.jev, e, jevKeyFor(input.cb, item, input.model))) continue;
    const ans = readAnswer((e!.answers as Record<string, JevAnswer>)[qid]);
    if (!ans) continue;
    out.push({ item, human: h, jev: ans.value, confidence: ans.confidence, pYes: ans.pYes });
  }
  return out;
}

const month = (iso: string) => (iso && !Number.isNaN(Date.parse(iso)) ? iso.slice(0, 7) : "日付不明");

function renderQuestion(qid: string, q: CodebookQuestion, rows: Scored[], humanN: number, stale: Map<StaleReason, string[]>, gateLabel: string | null): string[] {
  const out: string[] = [`## ${q.label}（\`${qid}\`）`, ""];
  if (gateLabel) out.push(`人が「${gateLabel}」に「はい」と答えた投稿だけを採点する。`, "");
  const staleN = [...stale.values()].reduce((a, k) => a + k.length, 0);
  if (staleN) out.push(`採点から外したラベル ${staleN} 件（${[...stale].map(([r, k]) => `${STALE_LABEL[r]} ${k.length}`).join("・")}）。画面で付け直すと使える。`, "");
  if (rows.length === 0) {
    out.push(humanN ? `使える人のラベル ${humanN} 件。今の条件の Jev の答えがまだ無いので \`bun run sns:classify run\` を実行する。` : "使える人のラベルがまだありません。", "");
    return out;
  }
  const ids = optionIds(q);
  const correct = rows.filter((r) => r.human === r.jev).length;
  const freq = new Map<string, number>();
  for (const r of rows) freq.set(r.human, (freq.get(r.human) ?? 0) + 1);
  const [majority, majorityN] = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  out.push(`- 件数: ${rows.length}`);
  out.push(`- 正解率: **${pct(correct / rows.length)}**（基準線: 全件「${optionLabel(q, majority)}」と答えると ${pct(majorityN / rows.length)}）`);
  if (q.type === "noul") {
    const pairs = rows.filter((r) => r.pYes !== null).map((r) => ({ label: r.human === "yes", p: r.pYes as number }));
    out.push(`- AUC ${num(rocAuc(pairs.map((x) => ({ label: x.label, score: x.p }))))} · Brier ${num(brierScore(pairs), 3)}（常に 0.5 で 0.250）· ECE ${num(expectedCalibrationError(pairs), 3)}`);
  }
  out.push("");

  const withConf = rows.filter((r) => r.confidence !== null);
  out.push("### 任せられる割合", "");
  if (withConf.length < rows.length) out.push(`確信度の返らなかった ${rows.length - withConf.length} 件は除いて数える。`, "");
  out.push("| 目標正解率 | 任せられる割合 | 件数 | 任せた分の正解率 | 境目の確信度 |", "| ---: | ---: | ---: | ---: | ---: |");
  for (const t of COVERAGE_TARGETS) {
    const c = coverageByConfidence(withConf.map((r) => ({ correct: r.human === r.jev, confidence: r.confidence as number })), t);
    out.push(`| ${pct(t)} | **${pct(c.coverage)}** | ${c.k}/${c.n} | ${pct(c.accuracy)} | ${num(c.minConfidence)} |`);
  }
  out.push("");

  out.push("### 構成比（人 vs Jev）", "", "研究で使う数字はこちら。個々の正解率が高くても、特定の選択肢に誤りが偏ると構成比がずれる。", "");
  out.push("| 選択肢 | 人 | Jev | 差 |", "| --- | ---: | ---: | ---: |");
  for (const id of ids) {
    const h = rows.filter((r) => r.human === id).length / rows.length;
    const j = rows.filter((r) => r.jev === id).length / rows.length;
    if (h === 0 && j === 0) continue;
    const d = Math.round((j - h) * 100);
    out.push(`| ${optionLabel(q, id)} | ${pct(h)} | ${pct(j)} | ${d > 0 ? "+" : ""}${d} pt |`);
  }
  out.push("");

  if (q.type === "choice") {
    const used = ids.filter((id) => rows.some((r) => r.human === id || r.jev === id));
    out.push("### 取り違え（行 = 人、列 = Jev）", "");
    out.push(`| 人 ＼ Jev | ${used.map((id) => optionLabel(q, id)).join(" | ")} |`, `| --- |${used.map(() => " ---: |").join("")}`);
    for (const h of used) out.push(`| ${optionLabel(q, h)} | ${used.map((j) => rows.filter((r) => r.human === h && r.jev === j).length || "·").join(" | ")} |`);
    out.push("");
  }

  const months = [...new Set(rows.map((r) => month(r.item.createdAt)))].sort();
  if (months.length > 1) {
    out.push("### 時期ごとの正解率", "", "時期で正解率が違うと、構成比の時系列に偽の変化が出る。件数の少ない月は読まない。", "");
    out.push("| 月 | 件数 | 正解率 |", "| --- | ---: | ---: |");
    for (const m of months) {
      const sub = rows.filter((r) => month(r.item.createdAt) === m);
      out.push(`| ${m} | ${sub.length} | ${pct(sub.filter((r) => r.human === r.jev).length / sub.length)} |`);
    }
    out.push("");
  }

  const misses = rows.filter((r) => r.human !== r.jev).sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0) || a.item.key.localeCompare(b.item.key));
  if (misses.length) {
    out.push(`### Jev の取り違え（${misses.length} 件、自信の強い順に 15 件まで）`, "", "ここを読んでコードブックの定義を直す。", "");
    out.push("| 人 | Jev | 確信度 | 本文 |", "| --- | --- | ---: | --- |");
    for (const r of misses.slice(0, 15)) out.push(`| ${optionLabel(q, r.human)} | ${optionLabel(q, r.jev)} | ${num(r.confidence)} | [${esc(short(r.item.text))}](${r.item.url}) |`);
    out.push("");
  }
  return out;
}

export function renderClassifyReport(input: ReportInput): string {
  const { cb, sample, labels, jev, coder } = input;
  const hashes = questionHashes(cb);
  const out: string[] = [];
  const mine = labels.coders[coder] ?? {};
  const current = sample.items.filter(
    (i) => mine[i.key] && Object.keys(cb.questions).every((q) => mine[i.key].answers[q] && !staleReason(mine[i.key], q, i, hashes, { includeV1: input.includeV1 })),
  );
  const jevNow = sample.items.filter((i) => jevMatches(jev, jev.results[i.key], jevKeyFor(cb, i, input.model)));
  const costs = jevNow.map((i) => jev.results[i.key].cost ?? 0);

  out.push(`# 分類の採点: ${cb.title}`, "");
  out.push(`生成: ${(input.now ?? new Date()).toISOString().slice(0, 10)} · \`bun run sns:classify report ${cb.id}\``, "");
  out.push("## 条件", "");
  out.push(`- コードブック: \`${cb.id}\` v${cb.version}（問いの定義のハッシュで、版の違うラベルを分ける）`);
  out.push(`- 前処理: \`${PREPROCESS}\`（人と Jev に同じ本文を見せる）`);
  out.push(`- 標本: ${sample.items.length} 件（無作為抽出 ${sample.draws.length} 回）`);
  out.push(`- 正解: コーダー \`${coder}\` の、今の定義・本文で付けたラベル ${current.length} 件（全問がそろっているもの）`);
  if (input.includeV1) out.push("- **v1 から移したラベル（コードブックの版が分からない）も、本文が同じなら使っている**。結論に使う前に付け直すこと");

  const shownUses = current.map((i) => mine[i.key].draftUse).filter((d) => d !== undefined);
  const accepted = shownUses.filter((d) => d.outcome === "accepted").length;
  if (shownUses.length) {
    out.push(
      `- うち下書き（${[...new Set(shownUses.map((d) => d.by))].join("・")}）を見せて付けた ${shownUses.length} 件：そのまま承認 ${accepted}・直して保存 ${shownUses.length - accepted}。下書きを見せずに付けた ${current.length - shownUses.length} 件。` +
        "下書きに引っ張られるほど、測れるのは「Jev と人」ではなく「Jev と下書き」に近づく",
    );
  }
  out.push(`- Jev: \`${input.model}\`・今の条件の答え ${jevNow.length} 件・$${costs.reduce((a, b) => a + b, 0).toFixed(5)}`);
  const sent = input.sends.reduce((a, s) => a + Object.values(s.counts).reduce((x, y) => x + y, 0), 0);
  if (input.sends.length) out.push(`- 外部への送信: ${input.sends.length} 回・延べ ${sent} 件（最後 ${input.sends.at(-1)!.at.slice(0, 10)}、送り先 ${input.sends.at(-1)!.destination}、項目 ${input.sends.at(-1)!.fields.join("・")}）`);
  out.push("");

  const coders = Object.keys(labels.coders).filter((c) => Object.keys(labels.coders[c]).length > 0).sort();
  if (coders.length >= 2) {
    out.push("## 人どうしの一致度（Krippendorff の α・名義）", "", "0.8 以上で結論に使える、0.667 未満は定義を見直す、が慣例の目安（Krippendorff 2004）。今の定義で付けたラベルだけを使う。", "");
    out.push("| 問い | 重なった件数 | 全員一致 | α |", "| --- | ---: | ---: | ---: |");
    for (const [qid, q] of Object.entries(cb.questions)) {
      const per = coders.map((c) => usableAnswers(input, c, qid).answers);
      const units = sample.items.map((i) => per.map((m) => m.get(i.key)).filter((v): v is string => !!v));
      const paired = units.filter((u) => u.length >= 2);
      const same = paired.filter((u) => u.every((v) => v === u[0])).length;
      out.push(`| ${q.label} | ${paired.length} | ${pct(paired.length ? same / paired.length : null)} | ${num(krippendorffAlphaNominal(units), 3)} |`);
    }
    out.push("");
  }

  if (shownUses.length) {
    out.push("## 下書きから直した割合", "", "下書きを見せて付けたラベルのうち、人が答えを変えた割合。0% に近い問いは、確かめずに承認している可能性もある。", "");
    out.push("| 問い | 下書きを見せた | 直した | 割合 |", "| --- | ---: | ---: | ---: |");
    // 比べるのは、そのとき実際に見せた下書き（ラベルに残したもの）。今の drafts.json とは比べない
    for (const [qid, q] of Object.entries(cb.questions)) {
      const pairs = current
        .filter((i) => mine[i.key].draftUse)
        .map((i) => ({ final: mine[i.key].answers[qid], draft: mine[i.key].draftUse!.answers?.[qid] }))
        .filter((x) => x.final && x.draft);
      const changed = pairs.filter((x) => x.final !== x.draft).length;
      out.push(`| ${q.label} | ${pairs.length} | ${changed} | ${pct(pairs.length ? changed / pairs.length : null)} |`);
    }
    out.push("");
  }

  for (const [qid, q] of Object.entries(cb.questions)) {
    const { answers, stale } = usableAnswers(input, coder, qid);
    const gate = gateOf(cb, qid);
    out.push(...renderQuestion(qid, q, scoreQuestion(input, qid), answers.size, stale, gate ? cb.questions[gate].label : null));
  }
  return `${out.join("\n")}\n`;
}

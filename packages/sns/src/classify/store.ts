// 分類の作業データ（sns/coding/<コードブック ID>/）の読み書き（v2）。形式は store/coding.ts。
// 書き込みはすべて sns/ のロックの中で行う（画面のラベル保存・CLI・削除の処理がぶつからないように）

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { datasetVersion, isQuarantined, listDatasetIds, readJson, readJsonl, writeJson } from "../store/dataset.js";
import {
  CODING_FILES,
  codingVersion,
  type CodingDraft,
  type CodingDrafts,
  type CodingJev,
  type CodingJevEntry,
  type CodingLabel,
  type CodingLabels,
  type CodingSample,
  type CodingSampleItem,
  type CodingSubset,
} from "../store/coding.js";
import { withLock } from "../store/lock.js";
import { assertName, codingDir, datasetDir, safeSnsPath } from "../store/paths.js";
import { isPostBuried, loadTombstones } from "../store/tombstones.js";
import { postKey, type SnsPost } from "../types.js";
import { questionHashes } from "./codebook.js";
import { draftOutcome, draftShown, optionIds, PREPROCESS, type Codebook } from "./logic.js";

export class V1CodingError extends Error {
  constructor(codebook: string) {
    super(`${codebook} の作業データは古い形式（v1）です。先に bun run sns:migrate --apply で移してください`);
  }
}

const file = (cb: string, name: string) => path.join(codingDir(cb), name);

/** v2 の作業データか、まだ何も無いことを確かめる */
export function assertV2(cb: string): void {
  if (codingVersion(cb) === 1) throw new V1CodingError(cb);
}

export const loadSample = (cb: string) => readJson<CodingSample>(file(cb, CODING_FILES.sample));
export const saveSample = (s: CodingSample) => writeJson(file(s.codebook, CODING_FILES.sample), { ...s, schemaVersion: 2 });
export const loadLabels = (cb: string): CodingLabels => readJson<CodingLabels>(file(cb, CODING_FILES.labels)) ?? { schemaVersion: 2, codebook: cb, coders: {} };
export const loadDrafts = (cb: string) => readJson<CodingDrafts>(file(cb, CODING_FILES.drafts));
export const loadJev = (cb: string): CodingJev => readJson<CodingJev>(file(cb, CODING_FILES.jev)) ?? { schemaVersion: 2, codebook: cb, updatedAt: "", results: {} };
export const saveJev = (j: CodingJev) => writeJson(file(j.codebook, CODING_FILES.jev), { ...j, schemaVersion: 2 });

export function loadSubset(cb: string, name: string): CodingSubset | null {
  assertName("サブセット", name);
  return readJson<CodingSubset>(path.join(codingDir(cb), "subsets", `${name}.json`));
}
export function saveSubset(cb: string, s: CodingSubset): void {
  assertName("サブセット", s.name);
  writeJson(path.join(codingDir(cb), "subsets", `${s.name}.json`), s);
}

/** 外部（Jev）に本文を送った記録。投稿の ID は残さない（削除の依頼のあとに残らないように） */
export type SendRecord = { at: string; destination: string; model: string; fields: string[]; preprocess: string; counts: Record<string, number> };
export function appendSend(cb: string, rec: SendRecord): void {
  const f = safeSnsPath(file(cb, CODING_FILES.sends));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, `${JSON.stringify(rec)}\n`);
}
export const loadSends = (cb: string) => readJsonl<SendRecord>(file(cb, CODING_FILES.sends));

// ---- ラベルが今の定義・本文で付けたものか ----

export type StaleReason = "v1" | "text" | "preprocess" | "definition";

/**
 * 問い 1 つの答えが、今のコードブックの定義と標本の本文で付けたものか。違えば理由を返す（null なら使える）。
 * includeV1 を付けると、v1 から移したラベル（版も前処理も分からない）を、本文が同じなら使う（レポートにその旨を書く）
 */
export function staleReason(
  label: CodingLabel,
  qid: string,
  item: Pick<CodingSampleItem, "textHash">,
  hashes: Record<string, string>,
  opts: { includeV1?: boolean } = {},
): StaleReason | null {
  if (label.textHash !== item.textHash) return "text";
  if (label.provenance === "v1-unknown") return opts.includeV1 ? null : "v1";
  if (label.preprocess !== PREPROCESS) return "preprocess";
  if (label.questionHashes?.[qid] !== hashes[qid]) return "definition";
  return null;
}

/** 下書きが使えるか（同じ本文・すべての問いが今の定義のときだけ） */
export function usableDraft(drafts: CodingDrafts | null, key: string, item: Pick<CodingSampleItem, "textHash">, hashes: Record<string, string>): CodingDraft | null {
  const d = drafts?.provenance === "v1-unknown" ? undefined : (drafts?.drafts[key] as CodingDraft | undefined);
  if (!d || typeof d !== "object" || !("answers" in d)) return null;
  if (d.textHash !== item.textHash || d.preprocess !== PREPROCESS) return null;
  return Object.keys(hashes).every((q) => d.questionHashes?.[q] === hashes[q]) ? d : null;
}

// ---- Jev の答えの取り置き ----

/** 取り置きのキー：モデル・問いのハッシュ・本文のハッシュ・前処理 */
export type JevKey = { model: string; questionsHash: string; textHash: string; preprocess: string };

/** 答えを、キーの各項目をそろえた形で読む（v1 から移した答えは、ファイルの model・questionsHash と v1 の前処理を使う） */
export function jevEntryKey(j: CodingJev, e: CodingJevEntry): Partial<JevKey> {
  return {
    model: e.model ?? j.model,
    questionsHash: e.questionsHash ?? j.questionsHash,
    textHash: e.textHash ?? undefined,
    // v1 は標本の本文の先頭 2,000 字を送っていた。今の前処理と同じ
    preprocess: e.preprocess ?? (j.provenance === "v1" ? PREPROCESS : undefined),
  };
}

export function jevMatches(j: CodingJev, e: CodingJevEntry | undefined, want: JevKey): boolean {
  if (!e) return false;
  const k = jevEntryKey(j, e);
  return k.model === want.model && k.questionsHash === want.questionsHash && k.textHash === want.textHash && k.preprocess === want.preprocess;
}

// ---- 外に送ってよい投稿 ----

/**
 * 標本の投稿のうち、今も v2 のデータセットにあり、隔離中でも期限切れでもなく、墓標の無いもの（ロックの中で呼ぶ）。
 * v1 から移した隔離中の投稿・削除の依頼のあった投稿を、Jev に送らないために使う
 */
export function liveSampleKeys(keys: Iterable<string>, now = new Date()): Set<string> {
  const want = new Set(keys);
  const tomb = loadTombstones();
  const live = new Set<string>();
  for (const id of listDatasetIds()) {
    if (datasetVersion(id) !== 2) continue;
    for (const p of readJsonl<SnsPost>(path.join(datasetDir(id), "posts.jsonl"))) {
      const k = postKey(p);
      if (!want.has(k) || isQuarantined(p) || isPostBuried(tomb, p)) continue;
      if (p.expiresAt && Date.parse(p.expiresAt) <= now.getTime()) continue;
      live.add(k);
    }
  }
  return live;
}

/** report.md を書く（ロックの中で呼ぶ。置き場所の外へのリンクは辿らず、書き換えは差し替えで行う） */
export function writeReport(cb: string, text: string): string {
  const f = safeSnsPath(file(cb, CODING_FILES.report));
  const tmp = safeSnsPath(`${f}.tmp-${process.pid}`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, f);
  return f;
}

// ---- 画面で見たものと保存の照合 ----

/**
 * 画面に出したときの条件（本文・前処理・問いの定義・見せた下書き）を 1 つの値にしたもの。
 * 画面はこの値を持って保存し、サーバーは保存のときに同じ値になるかを確かめる（開いたあとで本文・定義・下書きが変わったら保存しない）
 */
export function labelBasis(item: Pick<CodingSampleItem, "textHash">, hashes: Record<string, string>, shown: { draft: CodingDraft; by: string; createdAt: string } | null): string {
  const v = { t: item.textHash, p: PREPROCESS, h: hashes, d: shown ? { a: shown.draft.answers, by: shown.by, at: shown.createdAt } : null };
  return crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);
}

export class StaleViewError extends Error {
  constructor() {
    super("画面を開いたあとで、本文・問いの定義・下書きのどれかが変わりました。画面を読み直してから付けてください");
  }
}

// ---- 標本の本文を新しくする ----

/**
 * v2 のデータセットで本文が変わった投稿（再取得で textHash が変わったもの）は、標本の本文を新しくする。
 * 古い本文に付けたラベルと Jev の答えは、textHash が合わなくなるので採点から外れ、付け直し・問い直しの対象になる。
 * ロックの中で呼ぶ。返り値: 新しくした件数
 */
export function refreshSampleText(cb: string): number {
  const sample = loadSample(cb);
  if (!sample) return 0;
  const want = new Set(sample.items.map((i) => i.key));
  const latest = new Map<string, SnsPost>();
  for (const id of listDatasetIds()) {
    if (datasetVersion(id) !== 2) continue;
    for (const p of readJsonl<SnsPost>(path.join(datasetDir(id), "posts.jsonl"))) {
      const k = postKey(p);
      if (!want.has(k)) continue;
      const have = latest.get(k);
      if (!have || (p.lastFetchedAt ?? "") > (have.lastFetchedAt ?? "")) latest.set(k, p);
    }
  }
  let n = 0;
  const items = sample.items.map((i) => {
    const p = latest.get(i.key);
    if (!p || p.textHash === i.textHash) return i;
    n++;
    return { ...i, text: p.text ?? "", textHash: p.textHash };
  });
  if (n) {
    saveSample({ ...sample, items });
    fs.rmSync(safeSnsPath(file(cb, CODING_FILES.report)), { force: true });
  }
  return n;
}

// ---- ラベルの保存（画面から） ----

export type SaveLabelInput = {
  cb: Codebook;
  coder: string;
  key: string;
  /** 空ならその投稿のラベルを消す */
  answers: Record<string, string>;
  memo: string;
  /** 付けた画面。下書きを出したかは、ここと保存済みのラベル・下書きから決める（画面の申告は使わない） */
  view: { subset: string | null; drafts: boolean };
  /** 画面に出したときの条件（labelBasis）。画面からは必ず渡す。今の条件と違えば保存しない */
  basis?: string;
  now?: Date;
};

export async function saveLabel(input: SaveLabelInput): Promise<CodingLabels> {
  const { cb, coder, key } = input;
  assertName("コーダー", coder);
  return withLock(() => {
    assertV2(cb.id);
    const sample = loadSample(cb.id);
    const item = sample?.items.find((i) => i.key === key);
    if (!item) throw new Error(`標本にない投稿です: ${key}`);
    if (input.view.subset && !loadSubset(cb.id, input.view.subset)?.keys.includes(key)) throw new Error(`サブセット ${input.view.subset} にない投稿です`);
    const qids = Object.keys(cb.questions);
    const clear = Object.keys(input.answers).length === 0;
    if (!clear) {
      for (const [qid, q] of Object.entries(cb.questions)) {
        if (!optionIds(q).includes(input.answers[qid])) throw new Error(`「${q.label}」の答えがありません`);
      }
      for (const k of Object.keys(input.answers)) if (!(k in cb.questions)) throw new Error(`コードブックにない問いです: ${k}`);
    }
    const labels = loadLabels(cb.id);
    const mine = (labels.coders[coder] ??= {});
    const prev = mine[key];
    if (clear && !input.memo.trim()) {
      delete mine[key];
    } else {
      const hashes = questionHashes(cb);
      const drafts = loadDrafts(cb.id);
      const draft = usableDraft(drafts, key, item, hashes);
      const shown = draftShown({ draftsOn: input.view.drafts, hasUsableDraft: draft !== null, hasPreviousLabel: prev !== undefined });
      const by = drafts?.by ?? "unknown";
      const createdAt = drafts?.createdAt ?? "";
      if (input.basis !== undefined && !clear && input.basis !== labelBasis(item, hashes, shown && draft ? { draft, by, createdAt } : null)) throw new StaleViewError();
      mine[key] = {
        answers: clear ? {} : input.answers,
        ...(input.memo.trim() ? { memo: input.memo.trim() } : {}),
        labeledAt: (input.now ?? new Date()).toISOString(),
        textHash: item.textHash,
        provenance: "v2",
        preprocess: PREPROCESS,
        codebookVersion: cb.version,
        questionHashes: hashes,
        // 下書きを実際に見せた回だけ、承認したか直したかを残す
        ...(shown && draft && !clear ? { draftUse: { by, createdAt, answers: draft.answers, outcome: draftOutcome(draft.answers, input.answers, qids) } } : {}),
        view: input.view,
      };
    }
    labels.schemaVersion = 2;
    writeJson(file(cb.id, CODING_FILES.labels), labels);
    fs.rmSync(safeSnsPath(file(cb.id, CODING_FILES.report)), { force: true });
    return labels;
  });
}

/** 下書きを取り込む（{ "<platform:id>": { 問い: 答え } } の JSON）。今の本文と定義のハッシュを付けて保存する */
export async function importDrafts(cb: Codebook, answersByKey: Record<string, Record<string, string>>, by: string, now = new Date()): Promise<{ saved: number; skipped: string[] }> {
  return withLock(() => {
    assertV2(cb.id);
    const sample = loadSample(cb.id);
    if (!sample) throw new Error(`標本がありません。先に bun run sns:classify sample ${cb.id}`);
    const byKey = new Map(sample.items.map((i) => [i.key, i]));
    const hashes = questionHashes(cb);
    const drafts: Record<string, CodingDraft> = {};
    const skipped: string[] = [];
    for (const [key, answers] of Object.entries(answersByKey)) {
      const item = byKey.get(key);
      // すべての問いに選択肢どおりの答えがあり、問い以外のキーが無いものだけ（画面に余計なものを渡さない）
      const ok =
        item &&
        answers &&
        typeof answers === "object" &&
        Object.keys(answers).every((k) => k in cb.questions) &&
        Object.entries(cb.questions).every(([qid, q]) => optionIds(q).includes(answers[qid]));
      if (!item || !ok) {
        skipped.push(key);
        continue;
      }
      drafts[key] = { answers: Object.fromEntries(Object.keys(cb.questions).map((q) => [q, answers[q]])), textHash: item.textHash, questionHashes: hashes, preprocess: PREPROCESS };
    }
    const out: CodingDrafts = { schemaVersion: 2, codebook: cb.id, codebookVersion: cb.version, by, createdAt: now.toISOString(), provenance: "v2", drafts };
    writeJson(file(cb.id, CODING_FILES.drafts), out);
    return { saved: Object.keys(drafts).length, skipped };
  });
}

// 分類の作業データ（sns/coding/<コードブック ID>/）の、削除と期限に要るところだけ（§3・§5）。
// 標本・人のラベル・下書き・Jev の答えはどれも「platform:投稿 ID」のキーで引く（v1 も同じ）。
// ラベル付け・採点そのものは分類の PR（設計 §10 の 5）で足す。
//
//   sample.json  標本（v2 は本文の textHash と投稿者 ID を持つ）
//   labels.json  人のラベル（コーダーごと）
//   drafts.json  下書き
//   jev.json     Jev の答えの取り置き
//   subsets/     付け直す投稿の一覧
//   sends.jsonl  Jev（外部）に本文を送った記録（日時・送り先・件数。投稿の ID は残さない）
//   report.md    採点結果（作り直せるので、中身が変わったら消す）

import fs from "node:fs";
import path from "node:path";
import type { Platform } from "../types.js";
import { readJson, removeFile, writeJson } from "./dataset.js";
import { codingDir, codingRoot, safeSnsPath } from "./paths.js";

/** 来歴：v1-unknown は移植元から移したラベルで、コードブックの版も前処理も分からない（採点に使わない） */
export type Provenance = "v2" | "v1-unknown";

export type CodingSampleItem = {
  key: string;
  datasetId: string;
  platform: Platform;
  kind: string;
  url: string;
  text: string;
  textHash: string;
  createdAt: string;
  /** 投稿者（アカウント単位の削除の依頼で使う）。v1 から移して分からなければ null */
  authorId: string | null;
};

export type CodingSample = { schemaVersion?: 2; codebook: string; createdAt: string; draws: unknown[]; items: CodingSampleItem[] };

/** 下書きを実際に見せて付けたときだけ残す（見せていない回には付けない） */
/** 見せた下書き（作り手・取り込んだ日時・見せた答え）と、承認したか直したか */
export type DraftUse = { by: string; createdAt: string; answers?: Record<string, string>; outcome: "accepted" | "edited" };

export type CodingLabel = {
  answers: Record<string, string>;
  memo?: string;
  /** v1 から移したラベルの記録（画面の申告で、見せたかは分からない）。v2 は draftUse を使う */
  draft?: "accepted" | "edited";
  labeledAt: string;
  /** そのとき見た本文のハッシュ */
  textHash?: string | null;
  provenance?: Provenance;
  /** v2：見せた本文の前処理、コードブックの版、問いごとの定義のハッシュ */
  preprocess?: string;
  codebookVersion?: number;
  questionHashes?: Record<string, string>;
  draftUse?: DraftUse;
  /** v2：付けたときの画面（サブセット・下書きを出したか） */
  view?: { subset: string | null; drafts: boolean };
};
export type CodingLabels = { schemaVersion?: 2; codebook: string; coders: Record<string, Record<string, CodingLabel>> };

export type CodingDrafts = {
  schemaVersion?: 2;
  codebook: string;
  codebookVersion: number;
  by: string;
  createdAt: string;
  provenance?: Provenance;
  /** v1 は答えそのもの、v2 は { answers, textHash } */
  drafts: Record<string, unknown>;
};

/** 下書き 1 件（v2）。そのとき見た本文と、問いごとの定義のハッシュを持つ */
export type CodingDraft = { answers: Record<string, string>; textHash: string | null; questionHashes?: Record<string, string>; preprocess?: string };

/**
 * Jev の答え 1 件。取り置きのキーは「モデル・問いのハッシュ・本文のハッシュ・前処理」。
 * v1 から移した答えは model・questionsHash をファイルの側に持つ
 */
export type CodingJevEntry = {
  answers: unknown;
  ms: number;
  cost: number | null;
  textHash?: string | null;
  model?: string;
  questionsHash?: string;
  preprocess?: string;
  at?: string;
};

export type CodingJev = {
  schemaVersion?: 2;
  codebook: string;
  model?: string;
  questionsHash?: string;
  updatedAt: string;
  provenance?: "v2" | "v1";
  inputNote?: string;
  results: Record<string, CodingJevEntry>;
};

export type CodingSubset = { name: string; createdAt: string; seed: number; from: string; keys: string[] };

export const CODING_FILES = { sample: "sample.json", labels: "labels.json", drafts: "drafts.json", jev: "jev.json", sends: "sends.jsonl", report: "report.md" } as const;

export function listCodebookDirs(): string[] {
  const root = safeSnsPath(codingRoot());
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^[\w-]{1,80}$/.test(d.name))
    .map((d) => d.name)
    .sort();
}

export function codingVersion(codebook: string): 1 | 2 | null {
  const sample = readJson<CodingSample>(path.join(codingDir(codebook), CODING_FILES.sample));
  if (!sample) return null;
  return sample.schemaVersion === 2 ? 2 : 1;
}

/**
 * 当てはまるキーを、標本・ラベル・下書き・Jev の答え・サブセットから消す（ロックの中で呼ぶ）。
 * 何か消したら report.md も消す。返り値: 消した件数（ファイルをまたいだ延べ）
 */
export function purgeCodingKeys(drop: (key: string, authorId: string | null) => boolean, only?: (codebook: string) => boolean): number {
  let total = 0;
  for (const cb of listCodebookDirs()) {
    if (only && !only(cb)) continue;
    const dir = codingDir(cb);
    let removed = 0;
    const sampleFile = path.join(dir, CODING_FILES.sample);
    const sample = readJson<CodingSample>(sampleFile);
    const authors = new Map<string, string | null>();
    if (sample) {
      for (const i of sample.items) authors.set(i.key, i.authorId ?? null);
      const keep = sample.items.filter((i) => !drop(i.key, i.authorId ?? null));
      if (keep.length !== sample.items.length) {
        removed += sample.items.length - keep.length;
        writeJson(sampleFile, { ...sample, items: keep });
      }
    }
    const dropKey = (k: string) => drop(k, authors.get(k) ?? null);

    const labelsFile = path.join(dir, CODING_FILES.labels);
    const labels = readJson<CodingLabels>(labelsFile);
    if (labels) {
      let n = 0;
      for (const mine of Object.values(labels.coders)) {
        for (const k of Object.keys(mine)) {
          if (dropKey(k)) {
            delete mine[k];
            n++;
          }
        }
      }
      if (n) writeJson(labelsFile, labels);
      removed += n;
    }

    const draftsFile = path.join(dir, CODING_FILES.drafts);
    const drafts = readJson<CodingDrafts>(draftsFile);
    if (drafts) {
      let n = 0;
      for (const k of Object.keys(drafts.drafts)) {
        if (dropKey(k)) {
          delete drafts.drafts[k];
          n++;
        }
      }
      if (n) writeJson(draftsFile, drafts);
      removed += n;
    }

    const jevFile = path.join(dir, CODING_FILES.jev);
    const jev = readJson<CodingJev>(jevFile);
    if (jev) {
      let n = 0;
      for (const k of Object.keys(jev.results)) {
        if (dropKey(k)) {
          delete jev.results[k];
          n++;
        }
      }
      if (n) writeJson(jevFile, jev);
      removed += n;
    }

    const subsetsDir = safeSnsPath(path.join(dir, "subsets"));
    if (fs.existsSync(subsetsDir)) {
      for (const f of fs.readdirSync(subsetsDir).filter((f) => f.endsWith(".json"))) {
        const file = path.join(subsetsDir, f);
        const subset = readJson<CodingSubset>(file);
        if (!subset) continue;
        const keep = subset.keys.filter((k) => !dropKey(k));
        if (keep.length !== subset.keys.length) {
          removed += subset.keys.length - keep.length;
          writeJson(file, { ...subset, keys: keep });
        }
      }
    }

    if (removed) removeFile(path.join(dir, CODING_FILES.report));
    total += removed;
  }
  return total;
}

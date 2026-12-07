// コードブック（config/codebooks/<id>.yaml）を読み、人のラベル付けの画面と Jev の両方に同じ定義を渡す。
// 研究テーマ固有の問いはデータの側（config/codebooks/）に置き、コードには持たない。

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { JevQuestion } from "@research-desk/jev/client";
import { dataPath, EXAMPLES_CONFIG_DIR } from "@research-desk/shared";
import yaml from "js-yaml";
import { optionIds, type Codebook } from "./logic.js";

export type { Codebook, CodebookQuestion } from "./logic.js";

const ID_RE = /^[\w-]{1,80}$/;

/** コードブックの置き場所。データの側に無ければ、雛形（examples）を読むだけで使う */
export function codebooksDir(): string {
  const dir = dataPath("config", "codebooks");
  return fs.existsSync(dir) ? dir : path.join(EXAMPLES_CONFIG_DIR, "codebooks");
}

export function validateCodebook(cb: Codebook, expectedId?: string): Codebook {
  if (!cb?.id || !ID_RE.test(cb.id) || !cb.questions || Object.keys(cb.questions).length === 0) throw new Error("コードブックに id（英数字・_・-）と questions が必要です");
  if (expectedId && cb.id !== expectedId) throw new Error(`コードブックの id（${cb.id}）がファイル名（${expectedId}.yaml）と違います`);
  if (!Number.isInteger(cb.version) || cb.version < 1) throw new Error(`${cb.id}: version は 1 以上の整数にしてください`);
  for (const [qid, q] of Object.entries(cb.questions)) {
    if (q.type !== "noul" && q.type !== "choice") throw new Error(`${qid}: type は noul か choice`);
    if (q.type === "choice" && Object.keys(q.options ?? {}).length < 2) throw new Error(`${qid}: 選択肢が 2 つ以上必要です`);
    if (q.type === "noul") {
      if (q.criteria && (typeof q.criteria.yes !== "string" || typeof q.criteria.no !== "string")) throw new Error(`${qid}.criteria: yes と no の定義を書く`);
      for (const [target, value] of Object.entries(q.if_no ?? {})) {
        const t = cb.questions[target];
        if (!t || !optionIds(t).includes(value)) throw new Error(`${qid}.if_no: ${target}=${value} がコードブックにありません`);
      }
    }
  }
  return cb;
}

export function listCodebooks(dir = codebooksDir()): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".yaml"))
    .map((f) => f.replace(/\.yaml$/, ""))
    .filter((id) => ID_RE.test(id))
    .sort();
}

export function loadCodebook(id: string, dir = codebooksDir()): Codebook {
  if (!ID_RE.test(id)) throw new Error(`コードブック ID に使えない文字があります: ${id}`);
  const file = path.join(dir, `${id}.yaml`);
  if (!fs.existsSync(file)) throw new Error(`コードブックがありません: ${id}（config/codebooks/${id}.yaml を置く）`);
  return validateCodebook(yaml.load(fs.readFileSync(file, "utf8")) as Codebook, id);
}

/** Jev の問いに直す。選択肢の説明は 1 行ずつ渡す（移植元と同じ形。取り置きのハッシュを保つため変えない） */
export function toJevQuestions(cb: Codebook): Record<string, JevQuestion> {
  const out: Record<string, JevQuestion> = {};
  for (const [qid, q] of Object.entries(cb.questions)) {
    out[qid] =
      q.type === "noul"
        ? { type: "noul", instructions: q.instructions, ...(q.criteria ? { criteria: { true: q.criteria.yes, false: q.criteria.no } } : {}) }
        : {
            type: "choice",
            instructions: q.instructions,
            criteria: Object.fromEntries(Object.entries(q.options).map(([k, o]) => [k, `${o.label}: ${o.criteria}`])),
          };
  }
  return out;
}

const sha = (v: unknown, n = 12) => crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, n);

/** Jev に送る問い全体のハッシュ（移植元と同じ計算。v1 の答えも、問いが同じなら使える） */
export const jevQuestionsHash = (cb: Codebook) => sha(toJevQuestions(cb));

/**
 * 問いごとの定義のハッシュ。問い文・選択肢と定義・自分の if_no に加えて、
 * if_no でこの問いに自動で答えを入れる問いの定義（どの答えを入れるかを含む）も含める
 */
export function questionHashes(cb: Codebook): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [qid, q] of Object.entries(cb.questions)) {
    const gates = Object.entries(cb.questions)
      .filter(([, g]) => g.type === "noul" && g.if_no && qid in g.if_no)
      // 元の問いの定義が変わると、自動で入る答えの意味も変わる。元の問いの定義をまるごと含める
      .map(([gid, g]) => [gid, sha(g)])
      .sort();
    out[qid] = sha({ q, gates });
  }
  return out;
}

// ラベル付けの画面（/sns/label）が読むもの。サーバー側だけで使う。
// 画面に渡すのは、コードブックの定義と、前処理をした本文だけ（投稿者・反応数・リンク・Jev の答えは渡さない。§9）。
// 下書きは、画面に出す投稿の分だけを渡す（出さない投稿の下書きは、画面にも届かない）

import { createHash } from "node:crypto";
import { codingVersion, type CodingDrafts, type CodingLabels, type CodingSampleItem } from "../store/coding.js";
import { assertName } from "../store/paths.js";
import { listCodebooks, loadCodebook, questionHashes } from "./codebook.js";
import { draftShown, prepareText, type Codebook } from "./logic.js";
import { labelBasis, loadDrafts, loadLabels, loadSample, loadSubset, staleReason, usableDraft, type StaleReason } from "./store.js";

export type LabelItemState = {
  /** 投稿を指す値。投稿のキー（Bluesky では投稿者の ID を含む）は画面に渡さず、ハッシュにする */
  ref: string;
  text: string;
  /** none = まだ付けていない、current = 今の定義・本文で付けた、stale = 付け直しが要る */
  status: "none" | "current" | "stale";
  staleReasons: StaleReason[];
  /** 画面に最初に入れておく答え（付け直しの投稿は、今も使える問いの答えだけ） */
  answers: Record<string, string>;
  memo: string;
  /** 画面に出す下書き（出さない投稿には入れない） */
  draft: Record<string, string> | null;
  /** 画面に出したときの条件。保存のときにサーバーへ返し、そのあと本文・定義・下書きが変わっていたら保存しない */
  basis: string;
};

export type LabelView = {
  codebooks: string[];
  codebook: Codebook | null;
  /** 画面に出す案内（v1 の作業データ、標本が無いなど） */
  notice: string | null;
  coder: string;
  view: { subset: string | null; drafts: boolean };
  draftBy: string | null;
  items: LabelItemState[];
};

type Ctx = { cb: Codebook; coder: string; hashes: Record<string, string>; items: Map<string, CodingSampleItem>; labels: CodingLabels; drafts: CodingDrafts | null };

function context(cb: Codebook, coder: string): Ctx {
  return {
    cb,
    coder,
    hashes: questionHashes(cb),
    items: new Map((loadSample(cb.id)?.items ?? []).map((i) => [i.key, i])),
    labels: loadLabels(cb.id),
    drafts: loadDrafts(cb.id),
  };
}

function stateOf(ctx: Ctx, key: string, view: { drafts: boolean }): LabelItemState | null {
  const { cb, hashes } = ctx;
  const item = ctx.items.get(key);
  if (!item) return null;
  const label = ctx.labels.coders[ctx.coder]?.[key];
  const draft = usableDraft(ctx.drafts, key, item, hashes);
  const reasons = label ? [...new Set(Object.keys(cb.questions).map((q) => staleReason(label, q, item, hashes)).filter((r): r is StaleReason => r !== null))] : [];
  const keep = label ? Object.fromEntries(Object.entries(label.answers).filter(([q]) => q in cb.questions && !staleReason(label, q, item, hashes))) : {};
  const shown = draftShown({ draftsOn: view.drafts, hasUsableDraft: draft !== null, hasPreviousLabel: label !== undefined });
  const shownDraft = shown && draft ? { draft, by: ctx.drafts?.by ?? "unknown", createdAt: ctx.drafts?.createdAt ?? "" } : null;
  // メモだけ残して答えを消したラベルは、まだ付けていない扱い
  const answered = label !== undefined && Object.keys(cb.questions).every((q) => label.answers[q]);
  return {
    ref: refOf(key),
    text: prepareText(item.text),
    status: !answered ? "none" : reasons.length ? "stale" : "current",
    staleReasons: answered ? reasons : [],
    answers: keep,
    memo: label?.memo ?? "",
    // 問いの答えだけを渡す
    draft: shownDraft ? Object.fromEntries(Object.keys(cb.questions).map((q) => [q, shownDraft.draft.answers[q]])) : null,
    basis: labelBasis(item, hashes, shownDraft),
  };
}

export const refOf = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 16);

/** 画面から来た ref を、標本の投稿のキーに戻す */
export function keyFromRef(cb: Codebook, ref: string): string | null {
  return loadSample(cb.id)?.items.find((i) => refOf(i.key) === ref)?.key ?? null;
}

/** 1 件分（保存したあとに画面へ返す） */
export function labelItemState(cb: Codebook, coder: string, key: string, view: { drafts: boolean }): LabelItemState | null {
  return stateOf(context(cb, coder), key, view);
}

export function labelView(params: { codebook?: string; coder?: string; subset?: string; drafts?: string }): LabelView {
  const codebooks = listCodebooks();
  const id = params.codebook && codebooks.includes(params.codebook) ? params.codebook : codebooks[0];
  const coder = params.coder && /^[\w-]{1,40}$/.test(params.coder) ? params.coder : "main";
  const subsetName = params.subset && /^[\w-]{1,80}$/.test(params.subset) ? params.subset : null;
  // 付け直しのサブセットでは、下書きを既定で出さない（独立に付け直して、下書きに引っ張られていないか確かめるため）
  const drafts = params.drafts === "on" ? true : params.drafts === "off" ? false : subsetName === null;
  const view = { subset: subsetName, drafts };
  const empty: LabelView = { codebooks, codebook: null, notice: null, coder, view, draftBy: null, items: [] };
  if (!id) return { ...empty, notice: "コードブックがありません（config/codebooks/*.yaml）。" };
  const cb = loadCodebook(id);
  assertName("コーダー", coder);
  if (codingVersion(cb.id) === 1) return { ...empty, codebook: cb, notice: "この作業データは古い形式（v1）です。bun run sns:migrate --apply で移すと、ここで付けられます。" };
  const sample = loadSample(cb.id);
  if (!sample?.items.length) return { ...empty, codebook: cb, notice: `標本がまだありません。bun run sns:classify sample ${cb.id} を実行すると、ここに投稿が並びます。` };
  const subset = subsetName ? loadSubset(cb.id, subsetName) : null;
  if (subsetName && !subset) return { ...empty, codebook: cb, notice: `サブセット「${subsetName}」がありません。` };
  const only = subset ? new Set(subset.keys) : null;
  const ctx = context(cb, coder);
  const items = sample.items.filter((i) => !only || only.has(i.key)).map((i) => stateOf(ctx, i.key, view)!);
  const anyDraft = items.some((i) => i.draft);
  return { codebooks, codebook: cb, notice: null, coder, view, draftBy: anyDraft ? (loadDrafts(cb.id)?.by ?? null) : null, items };
}

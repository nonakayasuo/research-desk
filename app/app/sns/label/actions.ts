"use server";

import { loadCodebook } from "@research-desk/sns/classify/codebook";
import { saveLabel } from "@research-desk/sns/classify/store";
import { keyFromRef, labelItemState, type LabelItemState } from "@research-desk/sns/classify/view";

/**
 * 1 件分のラベルを保存する。画面に出したときの条件（basis）が今と違えば保存しない（開いたあとで本文・定義・下書きが変わった）。
 * 答えはすべての問いがそろっているときだけ受け付ける（途中の保存は採点を歪める）。
 * answers を空で送るとその投稿のラベルを消す。下書きを見せたかは、サーバーが保存済みのラベルと下書きから決める
 */
export async function saveLabelAction(
  codebookId: string,
  coder: string,
  ref: string,
  answers: Record<string, string>,
  memo: string,
  view: { subset: string | null; drafts: boolean },
  basis: string,
): Promise<{ ok: true; item: LabelItemState } | { ok: false; error: string }> {
  // 断った理由は画面に出す（本番の組み立てでは、投げた例外の文面は画面に届かない）
  try {
    const cb = loadCodebook(codebookId);
    const key = keyFromRef(cb, ref);
    if (!key) return { ok: false, error: "標本にない投稿です。画面を読み直してください" };
    await saveLabel({ cb, coder, key, answers, memo, view, basis });
    return { ok: true, item: labelItemState(cb, coder, key, view)! };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

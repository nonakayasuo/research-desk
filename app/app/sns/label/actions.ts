"use server";

import { loadCodebook } from "@research-desk/sns/classify/codebook";
import { saveLabel } from "@research-desk/sns/classify/store";
import { keyFromRef, labelItemState, type LabelItemState } from "@research-desk/sns/classify/view";

/**
 * 1 件分のラベルを保存する。答えはすべての問いがそろっているときだけ受け付ける（途中の保存は採点を歪める）。
 * answers を空で送るとその投稿のラベルを消す。下書きを見せたかは、サーバーが保存済みのラベルと下書きから決める
 */
export async function saveLabelAction(
  codebookId: string,
  coder: string,
  ref: string,
  answers: Record<string, string>,
  memo: string,
  view: { subset: string | null; drafts: boolean },
): Promise<LabelItemState> {
  const cb = loadCodebook(codebookId);
  const key = keyFromRef(cb, ref);
  if (!key) throw new Error("標本にない投稿です");
  await saveLabel({ cb, coder, key, answers, memo, view });
  return labelItemState(cb, coder, key, view)!;
}

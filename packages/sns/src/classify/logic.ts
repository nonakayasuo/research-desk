// 分類の決まりのうち、画面（クライアント）とサーバーの両方で使うもの。node の機能を import しない。

export type CodebookOption = { label: string; criteria: string };

export type NoulCodebookQuestion = {
  type: "noul";
  label: string;
  instructions: string;
  /** 「はい」「いいえ」それぞれの定義 */
  criteria?: { yes: string; no: string };
  /** 「いいえ」のとき、ほかの問いに自動で入れる答え（問い id → 選択肢 id） */
  if_no?: Record<string, string>;
};

export type ChoiceCodebookQuestion = {
  type: "choice";
  label: string;
  instructions: string;
  options: Record<string, CodebookOption>;
};

export type CodebookQuestion = NoulCodebookQuestion | ChoiceCodebookQuestion;

export type Codebook = { id: string; title: string; version: number; questions: Record<string, CodebookQuestion> };

/** はい／いいえの問いの答えは、選択式と同じく文字列で持つ */
export const NOUL_VALUES = ["yes", "no"] as const;

export function optionIds(q: CodebookQuestion): string[] {
  return q.type === "noul" ? [...NOUL_VALUES] : Object.keys(q.options);
}

export function optionLabel(q: CodebookQuestion, value: string): string {
  if (q.type === "noul") return value === "yes" ? "はい" : value === "no" ? "いいえ" : value;
  return q.options[value]?.label ?? value;
}

/**
 * 人にも Jev にも同じ本文を見せる（§9）。長い本文は両方で同じところで切る。
 * 名前（PREPROCESS）は前処理を変えたら変える。ラベルと Jev の答えに残し、違う前処理のものを混ぜない
 */
export const TEXT_MAX_CHARS = 2000;
export const PREPROCESS = "first-2000-chars";
export const prepareText = (text: string) => text.slice(0, TEXT_MAX_CHARS);

/** 答えを 1 つ入れる。「いいえ」なら if_no の答えを自動で入れ、「はい」に戻したら自動で入れた答えを外す */
export function applyAnswer(cb: Codebook, current: Record<string, string>, qid: string, value: string): Record<string, string> {
  const q = cb.questions[qid];
  let next = { ...current, [qid]: value };
  if (q.type === "noul" && q.if_no) {
    if (value === "no") next = { ...next, ...q.if_no };
    else for (const [t, v] of Object.entries(q.if_no)) if (next[t] === v) delete next[t];
  }
  return next;
}

/**
 * 下書きを画面に出すか。画面とサーバー（保存のときの記録）で同じ決まりを使う。
 * 出すのは：下書きを出す画面で、使える下書きがあり、このコーダーがまだ一度もラベルを付けていない投稿だけ
 * （付け直しの投稿には出さない。前のラベルか下書きか、どちらに引っ張られたか分からなくなるため）
 */
export function draftShown(opts: { draftsOn: boolean; hasUsableDraft: boolean; hasPreviousLabel: boolean }): boolean {
  return opts.draftsOn && opts.hasUsableDraft && !opts.hasPreviousLabel;
}

/** 確定した答えが下書きと同じか。比べるのはコードブックの全問 */
export function draftOutcome(draft: Record<string, string>, answers: Record<string, string>, qids: string[]): "accepted" | "edited" {
  return qids.every((q) => draft[q] === answers[q]) ? "accepted" : "edited";
}

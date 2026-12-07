// TypeSafe の判断専用モデル Jev を OpenRouter の Decisions API で呼ぶ。
// チャットではないので /api/v1/chat/completions ではなく /api/alpha/decisions に送る。
// 送るのは state（判断の材料）と questions（型つきの問い）で、返りは確率だけ（文章は生成しない）。

//
// このパッケージは Jev の型・通信と、人のラベルとの一致の指標だけを持つ。
// 鍵（OPENROUTER_API_KEY）の読み込み、問い、送る中身、取り置きの形式は、呼び出す側（papers・sns）が持つ。

export const DECISIONS_URL = "https://openrouter.ai/api/alpha/decisions";
/** 比較結果を後から読み直せるよう、版を固定したモデル名を既定にする（jev-latest は中身が変わる） */
export const DEFAULT_MODEL = "typesafe/jev-1.13";

/** criteria は「はい」「いいえ」それぞれの定義（文字列を渡すと 400 になる） */
export type NoulQuestion = { type: "noul"; instructions: string; criteria?: { true: string; false: string } };
export type ChoiceQuestion = { type: "choice"; instructions: string; criteria: Record<string, string> };
export type ScoreQuestion = { type: "score"; instructions: string; criteria: string[] };
export type JevQuestion = NoulQuestion | ChoiceQuestion | ScoreQuestion;

export type NoulAnswer = { type: "noul"; noul: number };
export type ChoiceAnswer = {
  type: "choice";
  choice: string;
  confidence?: number;
  probabilities?: Record<string, number>;
};
export type ScoreAnswer = {
  type: "score";
  /** 段階の位置（0 始まり）。確率の重み付き平均なので小数になることがある */
  score: number;
  confidence?: number;
  probabilities?: Record<string, number>;
  legend?: Record<string, string>;
};
export type JevAnswer = NoulAnswer | ChoiceAnswer | ScoreAnswer;

export type JevResponse = {
  answers: Record<string, JevAnswer>;
  model?: string;
  provider?: string;
  usage?: { input_tokens?: number; output_tokens?: number; cost?: number };
};

export type DecideResult = { response: JevResponse; ms: number };


function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** 1 件の state に問いをまとめて投げる。429 と 5xx だけは間を空けて 3 回まで繰り返す */
export async function decide(
  state: unknown,
  questions: Record<string, JevQuestion>,
  opts: { apiKey: string; model?: string },
): Promise<DecideResult> {
  const body = JSON.stringify({ model: opts.model ?? DEFAULT_MODEL, state, questions });
  for (let attempt = 0; ; attempt++) {
    const t0 = performance.now();
    const res = await fetch(DECISIONS_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${opts.apiKey}` },
      body,
    });
    const ms = performance.now() - t0;
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await sleep(2000 * 2 ** attempt);
      continue;
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`Jev ${res.status}: ${text.slice(0, 300)}`);
    const data = JSON.parse(text) as JevResponse & { error?: unknown };
    if (data.error) throw new Error(`Jev error: ${JSON.stringify(data.error).slice(0, 300)}`);
    if (!data.answers) throw new Error(`Jev response without answers: ${text.slice(0, 300)}`);
    return { response: data, ms };
  }
}

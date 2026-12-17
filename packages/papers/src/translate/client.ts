// 要旨の日本語訳を作らせる。送り先はモデル名で決まる（@research-desk/shared/llm）:
// `@cf/…` は Cloudflare Workers AI、それ以外（anthropic/… など）は OpenRouter。
// jev/client.ts が判断専用モデルの Decisions API を叩くのに対し、こちらは通常の chat completions を使う。

import { chatEndpoint, DEFAULT_CHAT_MODEL, type ChatEndpoint } from "@research-desk/shared/llm";

/**
 * 要旨の翻訳は定型作業なので、速くて安いモデルを既定にする。config.yaml の translate.model で変更できる。
 * 2026-12 に Workers AI の gpt-oss-120b へ切り替えた（Claude Haiku 4.5 と比べて訳の質は同程度、要旨 1 本 ~7 秒）
 */
export const DEFAULT_MODEL = DEFAULT_CHAT_MODEL;

/** 要旨 1 本ぶんの出力上限。ABSTRACT_MAX_CHARS 相当の要旨でも収まる */
export const MAX_TOKENS = 4000;

export const SYSTEM_PROMPT = [
  "You translate academic paper abstracts from English into Japanese for a researcher's reading queue.",
  "The user message gives the paper's title as context, then the abstract.",
  "Rules:",
  "- Translate the ABSTRACT ONLY. Never output the title, and never add labels such as \"題目\", \"抄録\", \"Abstract:\" or \"Title:\".",
  "- Output only the translation. No preamble, no notes, no quotation marks around the whole text.",
  "- Keep established Japanese technical terms; leave a term in English when no settled Japanese equivalent exists.",
  "- Keep the paragraph structure of the source. Do not summarize, shorten, or add interpretation.",
  "- Numbers, statistics, model names and citations stay exactly as written.",
  "- Use plain descriptive Japanese (だ・である調).",
].join("\n");

export type ChatResponse = {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  error?: { message?: string };
};

export type TranslateResult = { text: string; cost: number | null; ms: number };

/** 残高が尽きた。待っても通らないので、呼び出し側はここで打ち切る */
export class OutOfCreditsError extends Error {
  readonly kind = "out_of_credits";
}

export type FailureKind = "ok" | "retry" | "out_of_credits" | "fatal";

/**
 * 応答をどう扱うか決める。
 *
 * 402 には 2 種類ある。残高そのものが足りない場合は待っても無駄だが、
 * `in_flight_budget_exhausted`（同時実行中のぶんを引くと足りない）は、
 * 先行するリクエストが片付けば通る。前者だけを打ち切りにする。
 */
export function classifyResponse(status: number, body: string): FailureKind {
  if (status >= 200 && status < 300) return "ok";
  if (status === 429 || status >= 500) return "retry";
  if (status === 402) {
    let reason = "";
    try {
      reason = String((JSON.parse(body) as { error?: { metadata?: { reason?: string } } }).error?.metadata?.reason ?? "");
    } catch {
      // 本文が JSON でなければ残高不足として扱う
    }
    return reason === "in_flight_budget_exhausted" ? "retry" : "out_of_credits";
  }
  return "fatal";
}

const MAX_ATTEMPTS = 4;
/** 1 件の要旨の翻訳がこれ以上かかることはない。応答が返らないまま掴み続けるのを防ぐ */
const REQUEST_TIMEOUT_MS = 120_000;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * 待ち時間。同時に走っている分が一斉に同じ間隔で投げ直すと、また同じように衝突する。
 * ばらつきを入れて足並みを崩す。
 */
export function backoffMs(attempt: number, rand = Math.random): number {
  const base = 2000 * 2 ** attempt;
  return Math.round(base * (0.5 + rand()));
}

/** 1 件の要旨を訳す。429 と 5xx だけは間を空けて 3 回まで繰り返す */
export async function translateAbstract(
  abstract: string,
  opts: { model?: string; title?: string; endpoint?: ChatEndpoint },
): Promise<TranslateResult> {
  const model = opts.model ?? DEFAULT_MODEL;
  const endpoint = opts.endpoint ?? chatEndpoint(model);
  const user = opts.title
    ? `Context - the paper's title (do not translate or echo this line):\n${opts.title}\n\nTranslate this abstract:\n${abstract}`
    : `Translate this abstract:\n${abstract}`;
  const body = JSON.stringify({
    ...endpoint.extraBody,
    model,
    // 要旨 1 本の和訳に上限を切る。指定しないと OpenRouter が既定の 64000 を要求し、
    // 残高が少ないアカウントでは 402 で弾かれる。2500 字の要旨でも 4000 で足りる。
    max_tokens: MAX_TOKENS,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: user },
    ],
  });

  for (let attempt = 0; ; attempt++) {
    const t0 = performance.now();
    let res: Response;
    try {
      res = await fetch(endpoint.url, {
        method: "POST",
        headers: endpoint.headers,
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (e) {
      // 通信断とタイムアウト。掴んだまま待ち続けるより、間を空けて投げ直す
      if (attempt < MAX_ATTEMPTS) {
        await sleep(backoffMs(attempt));
        continue;
      }
      throw new Error(`translate 通信失敗: ${(e as Error).message}`);
    }
    const ms = performance.now() - t0;
    const text = await res.text();
    const kind = classifyResponse(res.status, text);
    if (kind === "retry" && attempt < MAX_ATTEMPTS) {
      await sleep(backoffMs(attempt));
      continue;
    }
    if (kind === "out_of_credits") {
      throw new OutOfCreditsError("OpenRouter の残高が足りません。https://openrouter.ai/settings/credits で追加してください");
    }
    if (!res.ok) throw new Error(`translate ${res.status}: ${text.slice(0, 300)}`);
    const data = JSON.parse(text) as ChatResponse;
    if (data.error) throw new Error(`translate error: ${JSON.stringify(data.error).slice(0, 300)}`);
    const out = data.choices?.[0]?.message?.content?.trim();
    if (!out) throw new Error(`translate: 空の応答 ${text.slice(0, 200)}`);
    return { text: out, cost: data.usage?.cost ?? null, ms };
  }
}

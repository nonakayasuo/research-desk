export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 最長の待ち時間。それ以上かかるレート制限は待たずに失敗として返し、次回にやり直す */
const MAX_WAIT_MS = 60_000;

/**
 * JSON を取る。429（レート制限）と 5xx は Retry-After か指数バックオフで再試行する。
 * それ以外の失敗は本文の先頭を添えて HttpError にする
 */
export async function getJson<T>(url: string, init: RequestInit = {}, retries = 3, onAttempt?: () => void): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    // 実際に送る要求ごとに呼ぶ（再試行も 1 回と数える。X の要求の上限に使う）
    onAttempt?.();
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
    if (res.ok) return (await res.json()) as T;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= retries) {
      const body = (await res.text()).slice(0, 300);
      throw new HttpError(res.status, `HTTP ${res.status} ${url.split("?")[0]}: ${body}`);
    }
    const after = Number(res.headers.get("retry-after"));
    const wait = Number.isFinite(after) && after > 0 ? after * 1000 : 1000 * 2 ** attempt;
    if (wait > MAX_WAIT_MS) {
      throw new HttpError(res.status, `HTTP ${res.status}: レート制限の解除まで ${Math.ceil(wait / 1000)} 秒かかるため中断しました`);
    }
    await sleep(wait);
  }
}

/** やり直しても同じになる失敗（X の検索で、取れる期間の外だけを求めた など） */
export class PermanentError extends Error {}

/** 1 回の実行で使ってよい要求の数を使い切った。次回にやり直す（§7 の skipped） */
export class BudgetError extends Error {}

/** 失敗をやり直せるものと、やり直しても同じになるものに分ける（§7 の状態） */
export function errorKind(e: unknown): "retryable_error" | "permanent_error" {
  if (e instanceof PermanentError) return "permanent_error";
  if (e instanceof HttpError) return e.status === 429 || e.status >= 500 ? "retryable_error" : "permanent_error";
  // 通信の失敗・時間切れ
  return "retryable_error";
}

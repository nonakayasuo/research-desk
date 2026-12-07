// OpenAlex への問い合わせを 1 か所にまとめる。
//
// 鍵を渡さないと、そのネットワークの IP を共有する全員で 1 日の無料枠を分け合うことになる。
// 実際 2026-09-27 に枠を使い切り、収集も enrich も止まった。鍵は無料で、専用の枠が付く。
// https://help.openalex.org/api/authentication/

import { loadRootEnv } from "../env.js";

export const OPENALEX_ROOT = "https://api.openalex.org";

/** .env か環境変数から鍵を読む。無ければ null（鍵なしでも動くが、共有枠になる） */
export function openAlexApiKey(): string | null {
  loadRootEnv();
  const key = process.env.OPENALEX_API_KEY?.trim();
  return key ? key : null;
}

/**
 * 鍵はヘッダで送る。クエリ文字列に載せるとログや再試行の警告に残るため。
 */
export function openAlexHeaders(key = openAlexApiKey()): Record<string, string> {
  return key ? { authorization: `Bearer ${key}` } : {};
}

/** OpenAlex への fetch。鍵があれば必ず付く */
export function openAlexFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, headers: { ...openAlexHeaders(), ...(init.headers ?? {}) } });
}

/** 収集の冒頭に 1 度だけ出す、枠の状態を伝える 1 行 */
export function keyStatusLine(key = openAlexApiKey()): string {
  return key
    ? "[collect] OpenAlex: 専用の API キーを使用"
    : "[collect] OpenAlex: API キーなし（IP 共有の無料枠。使い切ると収集が止まります → https://help.openalex.org/api/authentication/）";
}

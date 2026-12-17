// 和訳・紹介文に使う chat completions の送り先を、モデル名から決める。
//
// - `@cf/` で始まるモデル → Cloudflare Workers AI（OpenAI 互換の /ai/v1/chat/completions）
//     鍵: CLOUDFLARE_ACCOUNT_ID と CLOUDFLARE_API_TOKEN（Workers AI の権限）
// - それ以外 → OpenRouter（鍵: OPENROUTER_API_KEY）
//
// 既定は Workers AI の gpt-oss-120b。OpenRouter のモデル名（anthropic/… など）を書けば、そのまま OpenRouter に戻せる。
// Jev（判断専用モデル）は OpenRouter にしか無いので、ここは通さない（packages/jev）。

export const DEFAULT_CHAT_MODEL = "@cf/openai/gpt-oss-120b";

export type ChatProvider = "workers-ai" | "openrouter";

export type ChatEndpoint = {
  provider: ChatProvider;
  url: string;
  headers: Record<string, string>;
  /** そのモデルにだけ足す送信内容（推論の深さなど） */
  extraBody: Record<string, unknown>;
};

type Env = Record<string, string | undefined>;

export function providerOf(model: string): ChatProvider {
  return model.startsWith("@cf/") ? "workers-ai" : "openrouter";
}

/** そのモデルを使うのに足りない環境変数の名前。足りていれば空 */
export function missingKeys(model: string, env: Env = process.env): string[] {
  const need = providerOf(model) === "workers-ai" ? ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"] : ["OPENROUTER_API_KEY"];
  return need.filter((k) => !env[k]?.trim());
}

/** 鍵が足りないときに見せる文。どこで作るかまで書く */
export function missingKeysMessage(model: string, env: Env = process.env): string | null {
  const miss = missingKeys(model, env);
  if (!miss.length) return null;
  const where =
    providerOf(model) === "workers-ai"
      ? "Cloudflare のダッシュボード → 右上のアカウント → API トークン で「Workers AI」の権限のトークンを作り、アカウント ID と一緒に"
      : "https://openrouter.ai/keys で鍵を作り、";
  return `${miss.join(" と ")} がありません（model=${model}）。${where}リポジトリ直下の .env か環境変数に設定してください`;
}

/** 送り先を決める。鍵が足りなければ throw する（先に missingKeysMessage で確かめておくとよい） */
export function chatEndpoint(model: string, env: Env = process.env): ChatEndpoint {
  const msg = missingKeysMessage(model, env);
  if (msg) throw new Error(msg);
  if (providerOf(model) === "workers-ai") {
    const account = (env.CLOUDFLARE_ACCOUNT_ID as string).trim();
    return {
      provider: "workers-ai",
      url: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/v1/chat/completions`,
      headers: { "content-type": "application/json", authorization: `Bearer ${(env.CLOUDFLARE_API_TOKEN as string).trim()}` },
      // gpt-oss・GLM は推論の深さを選べる。low で速さと品質のつり合いがよかった（要旨 1 本 ~7 秒）
      extraBody: /gpt-oss|glm/.test(model) ? { reasoning_effort: "low" } : {},
    };
  }
  return {
    provider: "openrouter",
    url: "https://openrouter.ai/api/v1/chat/completions",
    headers: { "content-type": "application/json", authorization: `Bearer ${(env.OPENROUTER_API_KEY as string).trim()}` },
    extraBody: {},
  };
}

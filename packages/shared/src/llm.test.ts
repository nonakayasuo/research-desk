import { describe, expect, test } from "bun:test";
import { chatEndpoint, DEFAULT_CHAT_MODEL, missingKeys, missingKeysMessage, providerOf } from "./llm.js";

describe("llm の送り先", () => {
  test("@cf/ は Workers AI、それ以外は OpenRouter", () => {
    expect(providerOf(DEFAULT_CHAT_MODEL)).toBe("workers-ai");
    expect(providerOf("@cf/zai-org/glm-4.7-flash")).toBe("workers-ai");
    expect(providerOf("anthropic/claude-haiku-4.5")).toBe("openrouter");
  });

  test("足りない鍵をプロバイダーごとに返す", () => {
    expect(missingKeys("@cf/openai/gpt-oss-120b", { CLOUDFLARE_ACCOUNT_ID: "a" })).toEqual(["CLOUDFLARE_API_TOKEN"]);
    expect(missingKeys("anthropic/claude-haiku-4.5", { CLOUDFLARE_API_TOKEN: "t" })).toEqual(["OPENROUTER_API_KEY"]);
    expect(missingKeysMessage("@cf/openai/gpt-oss-120b", { CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_API_TOKEN: "t" })).toBeNull();
  });

  test("Workers AI は OpenAI 互換の URL と Bearer、gpt-oss には reasoning_effort を足す", () => {
    const e = chatEndpoint("@cf/openai/gpt-oss-120b", { CLOUDFLARE_ACCOUNT_ID: "acc", CLOUDFLARE_API_TOKEN: " tok " });
    expect(e.url).toBe("https://api.cloudflare.com/client/v4/accounts/acc/ai/v1/chat/completions");
    expect(e.headers.authorization).toBe("Bearer tok");
    expect(e.extraBody).toEqual({ reasoning_effort: "low" });
    expect(chatEndpoint("@cf/meta/llama-3.3-70b-instruct-fp8-fast", { CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_API_TOKEN: "t" }).extraBody).toEqual({});
  });

  test("OpenRouter は従来どおり", () => {
    const e = chatEndpoint("anthropic/claude-haiku-4.5", { OPENROUTER_API_KEY: "k" });
    expect(e.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(e.headers.authorization).toBe("Bearer k");
  });

  test("鍵が無ければ throw する", () => {
    expect(() => chatEndpoint("@cf/openai/gpt-oss-120b", {})).toThrow(/CLOUDFLARE_ACCOUNT_ID と CLOUDFLARE_API_TOKEN/);
  });
});

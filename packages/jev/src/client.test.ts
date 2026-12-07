import { afterEach, describe, expect, test } from "bun:test";
import { DECISIONS_URL, DEFAULT_MODEL, decide, type JevQuestion } from "./client.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const questions: Record<string, JevQuestion> = { relevant: { type: "noul", instructions: "Is it relevant?" } };
const ok = () => new Response(JSON.stringify({ answers: { relevant: { type: "noul", noul: 0.9 } }, model: DEFAULT_MODEL }), { status: 200 });

/** 呼ばれた要求を記録し、用意した応答を順に返す偽の fetch */
function fakeFetch(responses: Array<() => Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return responses[Math.min(calls.length - 1, responses.length - 1)]();
  }) as typeof fetch;
  return calls;
}

describe("decide", () => {
  test("Decisions API に、既定のモデル・state・問いだけを送る（切り出しの前と同じ要求）", async () => {
    const calls = fakeFetch([ok]);
    const { response } = await decide({ title: "T" }, questions, { apiKey: "k" });
    expect(response.answers.relevant).toEqual({ type: "noul", noul: 0.9 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(DECISIONS_URL);
    expect(DECISIONS_URL).toBe("https://openrouter.ai/api/alpha/decisions");
    expect(DEFAULT_MODEL).toBe("typesafe/jev-1.13");
    expect(calls[0].init.method).toBe("POST");
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe("Bearer k");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ model: "typesafe/jev-1.13", state: { title: "T" }, questions });
  });

  test("モデルを渡せばそれを使う", async () => {
    const calls = fakeFetch([ok]);
    await decide({}, questions, { apiKey: "k", model: "typesafe/jev-latest" });
    expect(JSON.parse(String(calls[0].init.body)).model).toBe("typesafe/jev-latest");
  });

  test("400 はやり直さずに失敗する", async () => {
    const calls = fakeFetch([() => new Response("bad", { status: 400 })]);
    await expect(decide({}, questions, { apiKey: "k" })).rejects.toThrow("Jev 400");
    expect(calls).toHaveLength(1);
  });

  test("答えの無い応答・error つきの応答は失敗にする", async () => {
    fakeFetch([() => new Response(JSON.stringify({ error: { message: "x" } }), { status: 200 })]);
    await expect(decide({}, questions, { apiKey: "k" })).rejects.toThrow("Jev error");
    fakeFetch([() => new Response(JSON.stringify({}), { status: 200 })]);
    await expect(decide({}, questions, { apiKey: "k" })).rejects.toThrow("without answers");
  });
});

import { describe, expect, test } from "bun:test";
import { needsTranslation } from "./run.js";
import { SYSTEM_PROMPT, DEFAULT_MODEL, classifyResponse, backoffMs } from "./client.js";
import { dedupePapers } from "../store/merge.js";
import { normalizePaper, type Paper } from "../types.js";

const paper = (over: Partial<Paper> = {}): Paper =>
  normalizePaper({ id: "x", category: "climate-misinformation", title: "T", url: "https://e.org", source: "openalex", ...over });

describe("needsTranslation", () => {
  test("要旨があって未訳なら訳す", () => {
    expect(needsTranslation(paper({ abstract: "An abstract." }))).toBe(true);
  });

  test("翻訳済みなら訳し直さない", () => {
    expect(needsTranslation(paper({ abstract: "An abstract.", abstractJa: "要旨。" }))).toBe(false);
  });

  test("--fresh なら訳し直す", () => {
    expect(needsTranslation(paper({ abstract: "An abstract.", abstractJa: "要旨。" }), true)).toBe(true);
  });

  test("要旨が無ければ対象外（--fresh でも）", () => {
    expect(needsTranslation(paper({ abstract: null }))).toBe(false);
    expect(needsTranslation(paper({ abstract: "   " }), true)).toBe(false);
  });
});

describe("再収集で翻訳を失わない", () => {
  test("新しく取得した未訳の同一論文が来ても、訳は残る", () => {
    const translated = paper({ id: "a", title: "Same Paper", abstract: "An abstract.", abstractJa: "訳した要旨。" });
    const incoming = paper({ id: "a", title: "Same Paper", abstract: "An abstract." });
    const merged = dedupePapers([translated, incoming]);
    expect(merged).toHaveLength(1);
    expect(merged[0].abstractJa).toBe("訳した要旨。");
  });

  test("順序が逆でも残る（勝者が未訳なら敗者から引き継ぐ）", () => {
    const translated = paper({ id: "a", title: "Same Paper", abstract: "An abstract.", abstractJa: "訳した要旨。", status: "new" });
    const incoming = paper({ id: "a", title: "Same Paper", abstract: "An abstract.", status: "reviewed" });
    const merged = dedupePapers([incoming, translated]);
    expect(merged[0].abstractJa).toBe("訳した要旨。");
  });
});

describe("翻訳の指示", () => {
  test("要約ではなく訳すこと、余計な前置きを付けないことを指示している", () => {
    expect(SYSTEM_PROMPT).toContain("Output only the translation");
    expect(SYSTEM_PROMPT).toContain("Do not summarize");
  });

  test("タイトルを訳文に混ぜないよう指示している", () => {
    // タイトルを文脈として渡すと「題目：」「抄録：」を付けて返してくることがあった
    expect(SYSTEM_PROMPT).toContain("Translate the ABSTRACT ONLY");
    expect(SYSTEM_PROMPT).toContain("題目");
  });

  test("既定モデルは OpenRouter 上の Claude", () => {
    expect(DEFAULT_MODEL).toStartWith("anthropic/claude-");
  });
});

describe("classifyResponse: 402 の 2 種類を区別する", () => {
  const inFlight = JSON.stringify({
    error: { message: "This request would exceed your available credits given your current in-flight requests.", code: 402, metadata: { reason: "in_flight_budget_exhausted" } },
  });
  const noCredits = JSON.stringify({
    error: { message: "This request requires more credits, or fewer max_tokens.", code: 402, metadata: { limit_source: "openrouter_credits" } },
  });

  test("同時実行ぶんで足りないだけなら、待てば通るので再試行する", () => {
    expect(classifyResponse(402, inFlight)).toBe("retry");
  });

  test("残高そのものが足りなければ打ち切る", () => {
    expect(classifyResponse(402, noCredits)).toBe("out_of_credits");
  });

  test("402 で本文が JSON でなければ残高不足として扱う", () => {
    expect(classifyResponse(402, "<html>error</html>")).toBe("out_of_credits");
  });

  test("429 と 5xx は再試行、4xx は打ち切り、2xx は成功", () => {
    expect(classifyResponse(429, "")).toBe("retry");
    expect(classifyResponse(503, "")).toBe("retry");
    expect(classifyResponse(400, "")).toBe("fatal");
    expect(classifyResponse(401, "")).toBe("fatal");
    expect(classifyResponse(200, "")).toBe("ok");
  });
});

describe("backoffMs", () => {
  test("試行が進むほど長く待つ", () => {
    expect(backoffMs(0, () => 0.5)).toBeLessThan(backoffMs(1, () => 0.5));
    expect(backoffMs(1, () => 0.5)).toBeLessThan(backoffMs(2, () => 0.5));
  });

  test("同じ試行でもばらつく（一斉に投げ直して再衝突させない）", () => {
    expect(backoffMs(0, () => 0)).not.toBe(backoffMs(0, () => 1));
  });

  test("ばらつきは基準の 0.5〜1.5 倍に収まる", () => {
    expect(backoffMs(0, () => 0)).toBe(1000);
    expect(backoffMs(0, () => 1)).toBe(3000);
  });
});

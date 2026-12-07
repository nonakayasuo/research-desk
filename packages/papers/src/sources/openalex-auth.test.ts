import { describe, expect, test } from "bun:test";
import { openAlexHeaders, keyStatusLine, OPENALEX_ROOT } from "./openalex-auth.js";

describe("openAlexHeaders", () => {
  test("鍵があれば Bearer で送る", () => {
    expect(openAlexHeaders("abc123")).toEqual({ authorization: "Bearer abc123" });
  });

  test("鍵が無ければ何も足さない（鍵なしでも動く）", () => {
    expect(openAlexHeaders(null)).toEqual({});
  });
});

describe("keyStatusLine", () => {
  test("鍵ありは専用枠と伝える", () => {
    expect(keyStatusLine("abc123")).toContain("専用");
  });

  test("鍵なしは共有枠であることと、取得先を伝える", () => {
    const line = keyStatusLine(null);
    expect(line).toContain("IP 共有");
    expect(line).toContain("help.openalex.org");
  });

  test("鍵そのものは出力しない", () => {
    expect(keyStatusLine("SECRET-KEY-VALUE")).not.toContain("SECRET-KEY-VALUE");
  });
});

describe("OPENALEX_ROOT", () => {
  test("問い合わせ先が 1 か所に集約されている", () => {
    expect(OPENALEX_ROOT).toBe("https://api.openalex.org");
  });
});

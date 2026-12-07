import { describe, expect, test } from "bun:test";
import { applyEnvText } from "./index.ts";

describe("applyEnvText", () => {
  test("先に読んだ値を上書きしない（ルートの .env → 外部の .env の順で読む）", () => {
    const env: Record<string, string | undefined> = {};
    applyEnvText("A=root", env);
    applyEnvText("A=extra\nB=extra", env);
    expect(env).toEqual({ A: "root", B: "extra" });
  });
  test("空の値は書いていないものとして飛ばし、後ろのファイルの値を遮らない", () => {
    const env: Record<string, string | undefined> = {};
    applyEnvText("OPENROUTER_API_KEY=\n# コメント", env);
    applyEnvText('OPENROUTER_API_KEY="sk-test"', env);
    expect(env.OPENROUTER_API_KEY).toBe("sk-test");
  });
  test("環境変数が空文字なら .env の値を使う", () => {
    const env: Record<string, string | undefined> = { K: "" };
    applyEnvText("K=v", env);
    expect(env.K).toBe("v");
  });
});

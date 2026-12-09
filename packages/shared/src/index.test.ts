import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { applyEnvText, configPath, dataPath, loadModules, modulesFile, NEW_USER_MODULES, saveModules, toCsv, writeFileAtomic } from "./index.ts";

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

describe("writeFileAtomic", () => {
  test("置き換えて書き、一時ファイルを残さない", () => {
    const file = dataPath("atomic", "a.json");
    writeFileAtomic(file, "1");
    writeFileAtomic(file, "2");
    expect(fs.readFileSync(file, "utf8")).toBe("2");
    expect(fs.readdirSync(path.dirname(file))).toEqual(["a.json"]);
  });
  test("置き換えに失敗したら、一時ファイルを消して投げる", () => {
    const dir = dataPath("atomic2", "target");
    fs.mkdirSync(path.join(dir, "child"), { recursive: true });
    expect(() => writeFileAtomic(dir, "x")).toThrow();
    expect(fs.readdirSync(path.dirname(dir))).toEqual(["target"]);
  });
});

describe("toCsv", () => {
  test("BOM・CRLF・引用符・式の頭を逃がす。数値はそのまま", () => {
    const csv = toCsv(["a", "b"], [["x,y", 'say "hi"'], ["-1", -1], ["=1+1", null], ["line\nbreak", true]]);
    expect(csv).toBe('\uFEFFa,b\r\n"x,y","say ""hi"""\r\n\'-1,-1\r\n\'=1+1,\r\n"line\nbreak",true\r\n');
  });
});

describe("機能の入り切り（modules.json）", () => {
  const reset = () => fs.rmSync(dataPath("config"), { recursive: true, force: true });
  test("新しく始める人（設定がまだ無い）は論文だけ。雛形を写したときに modules.json も書く", () => {
    reset();
    expect(loadModules()).toEqual(NEW_USER_MODULES);
    configPath("papers.yaml");
    expect(fs.existsSync(modulesFile())).toBe(true);
    expect(loadModules()).toEqual({ news: false, sns: false });
  });
  test("今までのデータ（papers.yaml はあるが modules.json が無い）は全部入りのまま", () => {
    reset();
    fs.mkdirSync(dataPath("config"), { recursive: true });
    fs.writeFileSync(dataPath("config", "papers.yaml"), "topic: x\n");
    expect(loadModules()).toEqual({ news: true, sns: true });
    // ほかの設定ファイルを雛形から写しても、modules.json は書かない
    configPath("news.yaml");
    expect(fs.existsSync(modulesFile())).toBe(false);
  });
  test("保存したらそれに従う", () => {
    reset();
    saveModules({ news: true, sns: false });
    expect(loadModules()).toEqual({ news: true, sns: false });
    reset();
  });
});

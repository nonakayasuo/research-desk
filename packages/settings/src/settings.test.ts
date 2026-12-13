import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configPath, dataDir, envSource, EXAMPLES_CONFIG_DIR, REPO_ROOT } from "@research-desk/shared";
import { formatEnvValue, setEnvLine, targetEnvFile, writeEnvKey } from "./env-file.js";
import { testService } from "./keys.js";
import { saveDataDir } from "./data-dir.js";
import { isExampleTopic, loadTheme, saveTheme, validateTheme } from "./theme.js";

describe(".env の書き直し", () => {
  test("ほかの行とコメントを残して値だけ置き換え、無ければ足す。2 行目以降の同じ鍵は空にする", () => {
    const text = "# 論文\nOPENALEX_API_KEY=\n# 和訳\nOPENROUTER_API_KEY=old\nOPENROUTER_API_KEY=dup\n";
    expect(setEnvLine(text, "OPENROUTER_API_KEY", "sk-new")).toBe("# 論文\nOPENALEX_API_KEY=\n# 和訳\nOPENROUTER_API_KEY=sk-new\nOPENROUTER_API_KEY=\n");
    expect(setEnvLine(text, "X_BEARER_TOKEN", "t")).toBe(`${text}X_BEARER_TOKEN=t\n`);
    expect(setEnvLine("# OPENALEX_API_KEY=x\n", "OPENALEX_API_KEY", "k")).toBe("# OPENALEX_API_KEY=x\nOPENALEX_API_KEY=k\n");
    expect(setEnvLine("A=1\nB=2", "A", null)).toBe("A=\nB=2\n");
  });

  test("空白や # を含む値は引用符で囲み、改行は断る", () => {
    expect(formatEnvValue("abc-123")).toBe("abc-123");
    expect(formatEnvValue("a b#c")).toBe('"a b#c"');
    expect(formatEnvValue('a "b"')).toBe(`'a "b"'`);
    expect(() => formatEnvValue("a\nb")).toThrow();
  });

  describe("書く先", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-env-"));
    const extra = path.join(dir, "extra.env");
    const root = path.join(REPO_ROOT, ".env");
    const hadRoot = fs.existsSync(root);
    beforeAll(() => {
      process.env.RESEARCH_DESK_ENV_FILE = extra;
      fs.writeFileSync(extra, "# 鍵\nOPENALEX_API_KEY=\n");
    });
    afterAll(() => {
      delete process.env.RESEARCH_DESK_ENV_FILE;
      fs.rmSync(dir, { recursive: true, force: true });
    });

    test("どこにも無い鍵は RESEARCH_DESK_ENV_FILE に書き、このプロセスの値も合わせる。消すとどの .env からも消える", () => {
      if (hadRoot && fs.readFileSync(root, "utf8").includes("OPENALEX_API_KEY=")) return; // 手元の .env に書いてあるときは飛ばす（触らない）
      expect(targetEnvFile("OPENALEX_API_KEY")).toBe(extra);
      expect(writeEnvKey("OPENALEX_API_KEY", " k-1 ")).toBe(extra);
      expect(fs.readFileSync(extra, "utf8")).toBe("# 鍵\nOPENALEX_API_KEY=k-1\n");
      expect(process.env.OPENALEX_API_KEY).toBe("k-1");
      expect(envSource("OPENALEX_API_KEY")).toBe(extra);
      if (process.platform !== "win32") expect(fs.statSync(extra).mode & 0o777).toBe(0o600);
      writeEnvKey("OPENALEX_API_KEY", null);
      expect(fs.readFileSync(extra, "utf8")).toBe("# 鍵\nOPENALEX_API_KEY=\n");
      expect(process.env.OPENALEX_API_KEY).toBeUndefined();
    });

    test("プロセスの環境変数で決まっている鍵は変えない", () => {
      process.env.X_BEARER_TOKEN = "from-shell";
      expect(() => writeEnvKey("X_BEARER_TOKEN", "t")).toThrow("環境変数");
      delete process.env.X_BEARER_TOKEN;
    });
  });
});

describe("鍵を試す", () => {
  const fake = (status: number, body: unknown = {}) => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const f = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    };
    return { f, calls };
  };

  test("入れた値で一回だけ問い合わせ、結果を一言で返す（値は返さない）", async () => {
    const ok = fake(200, { username: "desk-bot" });
    const r = await testService("discord-bot", { DISCORD_BOT_TOKEN: "tok" }, ok.f);
    expect(r).toEqual({ ok: true, message: "使えます（Bot「desk-bot」）" });
    expect((ok.calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bot tok");
    expect((await testService("openrouter", { OPENROUTER_API_KEY: "bad" }, fake(401).f)).message).toContain("鍵が違う");
  });

  test("Webhook は URL の形を確かめ、GET だけで送らない。X は試さない。足りない値は言う", async () => {
    const w = fake(200, { name: "研究" });
    expect((await testService("discord-webhook", { RESEARCH_CANDIDATES_WEBHOOK_URL: "https://example.com/x" }, w.f)).message).toContain("URL の形");
    expect(w.calls).toHaveLength(0);
    const r = await testService("discord-webhook", { RESEARCH_CANDIDATES_WEBHOOK_URL: "https://discord.com/api/webhooks/123/abc-DEF" }, w.f);
    expect(r.message).toBe("使えます（Webhook「研究」）");
    expect(w.calls[0].init?.method).toBeUndefined();
    expect((await testService("x", { X_BEARER_TOKEN: "t" }, w.f)).ok).toBe(false);
    expect((await testService("bluesky", { BLUESKY_HANDLE: "a.bsky.social" }, w.f)).message).toBe("アプリパスワードが入っていません");
  });

  test("つながらないときは、そう言う", async () => {
    const r = await testService("openalex", { OPENALEX_API_KEY: "k" }, async () => {
      throw new TypeError("fetch failed");
    });
    expect(r).toEqual({ ok: false, message: "インターネットにつながりませんでした" });
  });
});

describe("データの置き場所", () => {
  test("環境変数で決まっているときは変えない", () => {
    expect(() => saveDataDir("/tmp/x")).toThrow("環境変数");
  });

  test("画面の設定に書いた場所は、環境変数が無いときに使う", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-settings-"));
    const keep = process.env.RESEARCH_DESK_DATA;
    const keepSettings = process.env.RESEARCH_DESK_SETTINGS;
    process.env.RESEARCH_DESK_SETTINGS = path.join(dir, "settings.json");
    delete process.env.RESEARCH_DESK_DATA;
    try {
      expect(() => saveDataDir("relative/path")).toThrow("から始まる");
      expect(() => saveDataDir(path.join(dir, "no", "such"))).toThrow("一つ上のフォルダ");
      const saved = saveDataDir(path.join(dir, "data"));
      expect(fs.existsSync(saved)).toBe(true);
      expect(JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8")).dataDir).toBe(saved);
    } finally {
      process.env.RESEARCH_DESK_DATA = keep;
      process.env.RESEARCH_DESK_SETTINGS = keepSettings;
      fs.rmSync(dir, { recursive: true, force: true });
    }
    expect(dataDir()).toBe(keep!);
  });
});

describe("研究テーマ", () => {
  beforeAll(() => {
    for (const n of ["papers.yaml", "news.yaml", "sns.yaml", "candidates.json"]) fs.rmSync(path.join(dataDir(), "config", n), { force: true });
  });

  test("雛形（中立）を読める。テーマと検索語は空なので、そのままでは保存できない", () => {
    const t = loadTheme();
    expect(t.papers.topic).toBe("");
    expect(t.papers.categories.map((c) => c.id)).toEqual(["main"]);
    expect(t.papers.queries).toEqual([{ id: "main", category: "main", openalex: [], arxiv: [] }]);
    expect(t.news.queries).toEqual([]);
    expect(t.sns.keywords).toEqual([]);
    expect(t.candidates.maxPapers).toBe(10);
    expect(t.candidates.delivery).toBe("app");
    expect(validateTheme(t)).toEqual(["研究テーマを書いてください", "論文の検索語 1 に、OpenAlex か arXiv の検索語を 1 つ以上書いてください"]);
  });

  test("直したところだけを書き、注釈と画面に出していない項目を残す", () => {
    const t = loadTheme();
    t.papers.topic = "how cancer screening information spreads";
    t.papers.categories = [
      { id: "", label: "がん", labelEn: "Oncology", advanced: false, groups: [["cancer", "tumor"], ["screening"]] },
      ...t.papers.categories.filter((c) => c.id === "main"),
    ];
    t.papers.queries = [{ id: "", category: "#0", openalex: ["cancer screening", " cancer screening ", ""], arxiv: [] }];
    t.news.queries = [{ id: "", category: "#0", ja: ["がん検診"], en: [] }];
    t.news.googleNews = false;
    t.sns.keywords = ["がん検診"];
    t.candidates.adoptUserIds = ["123456789012345678"];
    const r = saveTheme(t);
    expect(r.ok).toBe(true);
    const papers = fs.readFileSync(configPath("papers.yaml"), "utf8");
    expect(papers).toContain("# 研究テーマ（英語で 1〜2 文）");
    expect(papers).toContain("oncology:\n    label: がん\n    label_en: Oncology\n    relevance:\n      groups:\n        - [ cancer, tumor ]");
    expect(papers).toContain("main:\n    label: メイン");
    expect(papers).toContain("per_query: 40"); // sources は触らない
    expect(papers).toContain("oncology:\n    openalex:\n      - cancer screening\n    category: oncology");
    const news = fs.readFileSync(configPath("news.yaml"), "utf8");
    expect(news).toContain("google_news:\n  enabled: false");
    expect(news).toContain("outlets:"); // 媒体は触らない
    expect(news).toContain("ja: [ がん検診 ]");
    const c = JSON.parse(fs.readFileSync(configPath("candidates.json"), "utf8"));
    expect(Object.keys(c)[0]).toBe("_comment");
    expect(c.adopt_user_ids).toEqual(["123456789012345678"]);
    expect(c.delivery).toBe("app");
    if (r.ok) expect(r.theme.papers.categories.map((x) => x.id)).toEqual(["oncology", "main"]);
  });

  test("収集元の入り切り。arXiv は書いていなければ使う、ほかは入れたときだけ", () => {
    const t = loadTheme();
    expect(t.papers.sources).toEqual({ arxiv: true, pubmed: false, crossref: false, semanticscholar: false });
    t.papers.sources.pubmed = true;
    t.papers.sources.arxiv = false;
    expect(saveTheme(t).ok).toBe(true);
    const papers = fs.readFileSync(configPath("papers.yaml"), "utf8");
    expect(papers).toContain("pubmed:\n    # 医学・生命科学（NCBI）。MeSH・[tiab] などの PubMed の書き方も使える\n    enabled: true");
    expect(papers).toContain("per_query: 5\n    enabled: false");
    expect(loadTheme().papers.sources).toEqual({ arxiv: false, pubmed: true, crossref: false, semanticscholar: false });
    t.papers.sources = { arxiv: true, pubmed: false, crossref: false, semanticscholar: false };
    expect(saveTheme(t).ok).toBe(true);
  });

  test("足りないところがあれば書かずに理由を返す", () => {
    const before = fs.readFileSync(configPath("papers.yaml"), "utf8");
    const t = loadTheme();
    t.papers.topic = " ";
    t.papers.queries[0].category = "no-such";
    t.candidates.maxNews = 99;
    t.candidates.adoptUserIds = ["me"];
    const r = saveTheme(t);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual(["研究テーマを書いてください", "論文の検索語 1 の分類を選んでください", "1 回に届けるニュースの数は 0〜50 にしてください", "👍 を数える人は、Discord のユーザー ID（数字）で書いてください"]);
    expect(fs.readFileSync(configPath("papers.yaml"), "utf8")).toBe(before);
  });

  test("空のテーマと、例のテーマの文のままは「まだ書いていない」", () => {
    expect(isExampleTopic("  ")).toBe(true);
    const example = fs.readFileSync(path.join(EXAMPLES_CONFIG_DIR, "..", "themes", "climate-misinformation", "papers.yaml"), "utf8").match(/^topic: (.+)$/m)?.[1] ?? "";
    expect(example.length).toBeGreaterThan(10);
    expect(isExampleTopic(example.replace(/^['"]|['"]$/g, ""))).toBe(true);
    expect(isExampleTopic("how cancer screening information spreads")).toBe(false);
  });

  test("雛形は変えていない", () => {
    expect(fs.readFileSync(path.join(EXAMPLES_CONFIG_DIR, "papers.yaml"), "utf8")).toContain('topic: ""');
  });
});

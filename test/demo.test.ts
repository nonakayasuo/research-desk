// 見本のデータ（examples/demo）と、見本の開け閉め（docs/gui-design.md §2.5）。
// 置き場所は test/preload.ts の一時フォルダ。見本の写しも一時フォルダの下（画面の設定の隣）に作る
import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inboxInfo, loadInbox } from "../packages/candidates/src/inbox.ts";
import { startJob, tick } from "../packages/jobs/src/launch.ts";
import { loadArticlesFile } from "../packages/news/src/store.ts";
import { ARTICLES_JSON } from "../packages/news/src/paths.ts";
import { loadNetwork } from "../packages/papers/src/network/fetch.ts";
import { NETWORK_JSON, PAPERS_JSON } from "../packages/papers/src/paths.ts";
import { loadPapersFile } from "../packages/papers/src/store/merge.ts";
import { loadAnalysis } from "../packages/sns/src/analysis/store.ts";
import { listDatasetIds } from "../packages/sns/src/store/dataset.ts";
import { dataDir, demoDataDir, endDemo, isDemo, loadAppSettings, REPO_ROOT, startDemo } from "../packages/shared/src/index.ts";

const REAL = process.env.RESEARCH_DESK_DATA!;
const resetCache = () => delete (globalThis as { __researchDeskDemo?: boolean }).__researchDeskDemo;

afterAll(() => {
  delete process.env.RESEARCH_DESK_DEMO_AWARE;
  resetCache();
});

describe("見本を開け閉めする", () => {
  test("画面のサーバーでは、見本の写しを読み、閉じると元の置き場所に戻る", () => {
    process.env.RESEARCH_DESK_DEMO_AWARE = "1";
    resetCache();
    expect(dataDir()).toBe(REAL);

    startDemo();
    expect(isDemo()).toBe(true);
    expect(loadAppSettings().demo).toBe(true);
    expect(dataDir()).toBe(demoDataDir());
    // 読み込んだときに決まるパスも引き直される
    expect(PAPERS_JSON.startsWith(demoDataDir())).toBe(true);
    expect(ARTICLES_JSON.startsWith(demoDataDir())).toBe(true);

    expect(loadPapersFile(PAPERS_JSON).papers.length).toBeGreaterThan(10);
    expect(loadArticlesFile().articles.length).toBeGreaterThan(10);
    expect(loadNetwork()?.papers.length).toBeGreaterThan(5);
    const ids = listDatasetIds();
    expect(ids.length).toBe(1);
    expect(loadAnalysis(ids[0])).not.toBeNull();

    // 受信箱の候補は、いつ開いても期限が残っている
    const inbox = loadInbox();
    expect(inbox.entries.length).toBeGreaterThan(0);
    const info = inboxInfo();
    for (const until of Object.values(info.until)) expect(new Date(until).getTime()).toBeGreaterThan(Date.now());

    endDemo();
    expect(isDemo()).toBe(false);
    expect(dataDir()).toBe(REAL);
    expect(PAPERS_JSON).toBe(path.join(REAL, "papers", "papers.json"));
    expect(NETWORK_JSON).toBe(path.join(REAL, "papers", "network.json"));
  });

  test("見本のあいだは、仕事を動かさない（ボタンでも予定でも）", () => {
    process.env.RESEARCH_DESK_DEMO_AWARE = "1";
    resetCache();
    startDemo();
    const r = startJob("candidates");
    expect(r.ok).toBe(false);
    expect(r.message).toContain("見本");
    expect(tick(new Date())).toEqual([]);
    endDemo();
  });

  test("見本を開き直すと、前に触った跡は消える", () => {
    process.env.RESEARCH_DESK_DEMO_AWARE = "1";
    resetCache();
    startDemo();
    fs.writeFileSync(path.join(demoDataDir(), "papers", "scratch.txt"), "x");
    endDemo();
    startDemo();
    expect(fs.existsSync(path.join(demoDataDir(), "papers", "scratch.txt"))).toBe(false);
    endDemo();
  });

  test("CLI や仕事のプロセスは、設定に見本の印があっても見本に切り替わらない", () => {
    process.env.RESEARCH_DESK_DEMO_AWARE = "1";
    resetCache();
    startDemo();
    delete process.env.RESEARCH_DESK_DEMO_AWARE;
    resetCache();
    expect(loadAppSettings().demo).toBe(true);
    expect(isDemo()).toBe(false);
    expect(dataDir()).toBe(REAL);
    process.env.RESEARCH_DESK_DEMO_AWARE = "1";
    resetCache();
    endDemo();
  });
});

describe("見本のデータ", () => {
  test("scripts/make-demo.ts で作り直しても、コミットしたものと同じ", () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "research-desk-demo-"));
    const env = { ...process.env };
    delete env.RESEARCH_DESK_DEMO_AWARE;
    const r = Bun.spawnSync([process.execPath, path.join(REPO_ROOT, "scripts", "make-demo.ts"), out], { env, stdout: "pipe", stderr: "pipe" });
    expect(r.exitCode, r.stderr.toString()).toBe(0);
    const list = (dir: string): string[] =>
      fs
        .readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => path.relative(dir, path.join(d.parentPath, d.name)))
        .sort();
    const committed = path.join(REPO_ROOT, "examples", "demo");
    expect(list(out)).toEqual(list(committed));
    // 改行の違いは見ない（Windows の checkout では、写した設定の雛形が CRLF になる）
    const read = (dir: string, f: string) => fs.readFileSync(path.join(dir, f), "utf8").replace(/\r\n/g, "\n");
    for (const f of list(committed)) expect(read(out, f), f).toBe(read(committed, f));
    fs.rmSync(out, { recursive: true, force: true });
  }, 60_000);

  test("実在のサイト・アカウントを指していない（URL は example.org、DOI は例示用の 10.5555）", () => {
    const dir = path.join(REPO_ROOT, "examples", "demo");
    for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
      const file = path.join(dir, f);
      if (!fs.statSync(file).isFile() || f.startsWith("config")) continue;
      const text = fs.readFileSync(file, "utf8");
      for (const url of text.match(/https?:\/\/[^\s"')]+/g) ?? []) expect(url, f).toMatch(/^https:\/\/example\.org\//);
      for (const doi of text.match(/\b10\.\d{4,9}\/[^\s"]+/g) ?? []) expect(doi, f).toMatch(/^10\.5555\//);
    }
  });
});

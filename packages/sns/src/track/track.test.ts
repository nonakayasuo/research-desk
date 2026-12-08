import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import type { NewsArticle } from "@research-desk/news/types";
import type { Adapter } from "../adapters/types.js";
import { parseConfig, type SnsConfig } from "../config.js";
import { BudgetError, HttpError } from "../http.js";
import { loadDataset } from "../store/dataset.js";
import { trackFile } from "../store/paths.js";
import { fakeAdapter, post, resetSns } from "../test-helpers.js";
import { applyResult, claimWork, enqueueTrack, loadTrack, NO_KEY_GIVE_UP_DAYS, saveTrack, selectWork, type TrackFile } from "./queue.js";
import { articleFailed, runTrack, type TrackDeps } from "./run.js";

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-12-08T06:45:00.000Z");
const at = (days: number, hours = 0) => new Date(T0.getTime() + days * DAY + hours * 60 * 60 * 1000);

const on = (over: Record<string, unknown> = {}): SnsConfig => parseConfig({ track: { enabled: true }, ...over });

function article(id: string, over: Partial<NewsArticle> = {}): NewsArticle {
  return {
    id,
    title: `気候変動の対策をめぐる記事 ${id}`,
    url: `https://news.example.test/a/${id}`,
    googleUrl: null,
    sourceName: "例",
    sourceDomain: "news.example.test",
    feed: "outlet:example",
    lang: "ja",
    category: "",
    matchedQueries: [],
    publishedAt: "2026-12-07T00:00:00.000Z",
    collectedAt: "2026-12-07T01:00:00.000Z",
    snippet: "",
    status: "queued",
    readAt: null,
    memo: null,
    ...over,
  };
}

/** 検索で 1 件返す Bluesky。fail に入れた回数だけ失敗する */
function bluesky(opts: { fail?: unknown[] } = {}) {
  const fails = [...(opts.fail ?? [])];
  return fakeAdapter({
    search: (q) => {
      const f = fails.shift();
      if (f) throw f;
      return { posts: [post(`p-${q.url?.split("/").pop()}`)], truncated: null, effective: { since: q.since, until: q.until ?? T0.toISOString() } };
    },
  });
}

function deps(adapters: Adapter[], articles: NewsArticle[], now: Date): TrackDeps {
  return { adapters, loadArticles: () => articles, now: () => now, log: () => {}, pauseMs: 0 };
}

const rounds = (t: TrackFile, id: string) => t.items.find((i) => i.articleId === id)!.rounds.map((r) => `${r.platform}#${r.round}:${r.status}`);

beforeEach(() => resetSns());

describe("sns:track", () => {
  test("既定の設定（Bluesky だけ）で、初回と 7・28 日後の取り直しを終えたら追跡を終える", async () => {
    const cfg = on();
    const a = [article("a1")];
    const b = bluesky();
    await runTrack(cfg, deps([b], a, at(0)));
    let t = loadTrack();
    expect(rounds(t, "a1")).toEqual(["bluesky#0:success", "bluesky#1:pending", "bluesky#2:pending"]);
    expect(loadDataset("article-a1")!.posts).toHaveLength(1);

    // 6 日後はまだ。7 日後の毎日の起動で 1 回目の取り直し（始めた時刻から数えるので、同じ時刻の起動で拾える）
    expect((await runTrack(cfg, deps([b], a, at(6)))).results).toHaveLength(0);
    await runTrack(cfg, deps([b], a, at(7)));
    await runTrack(cfg, deps([b], a, at(28)));
    t = loadTrack();
    expect(rounds(t, "a1")).toEqual(["bluesky#0:success", "bluesky#1:success", "bluesky#2:success"]);
    expect(t.items[0].doneAt).not.toBeNull();
    expect(b.calls.search).toBe(3);
    // 終えたあとは何もしない
    expect((await runTrack(cfg, deps([b], a, at(60)))).results).toHaveLength(0);
  });

  test("candidates が止まっていても、採用済みの記事から拾い、失敗した回は次の日にやり直す", async () => {
    const cfg = on();
    const a = [article("a1"), article("a2", { status: "new" }), article("a3", { status: "rejected" })];
    const b = bluesky({ fail: [new HttpError(503, "down")] });
    const r1 = await runTrack(cfg, deps([b], a, at(0)));
    expect(r1.picked).toBe(1); // 採用（queued・reviewed）だけ
    expect(articleFailed(r1.results[0])).toBe(true);
    expect(rounds(loadTrack(), "a1")).toEqual(["bluesky#0:retryable_error"]);
    // 同じ日のうちはやり直さない
    expect((await runTrack(cfg, deps([b], a, at(0, 2)))).results).toHaveLength(0);
    await runTrack(cfg, deps([b], a, at(1)));
    expect(rounds(loadTrack(), "a1")[0]).toBe("bluesky#0:success");
  });

  test("candidates から積んだ記事も同じ待ち行列に入り、二重には積まない", async () => {
    const cfg = on();
    expect(await enqueueTrack([{ articleId: "a1", adoptedAt: T0.toISOString() }], cfg, T0)).toBe(1);
    expect(await enqueueTrack([{ articleId: "a1", adoptedAt: T0.toISOString() }], cfg, T0)).toBe(0);
    const r = await runTrack(cfg, deps([bluesky()], [article("a1")], at(0)));
    expect(r.picked).toBe(0);
    expect(loadTrack().items.map((i) => i.source)).toEqual(["candidates"]);
  });

  test("track.enabled が false なら、積みも追いもしない（ファイルも作らない）", async () => {
    const cfg = parseConfig({});
    expect(await enqueueTrack([{ articleId: "a1", adoptedAt: T0.toISOString() }], cfg, T0)).toBe(0);
    const r = await runTrack(cfg, deps([bluesky()], [article("a1")], at(0)));
    expect(r.enabled).toBe(false);
    expect(fs.existsSync(trackFile())).toBe(false);
  });

  test("期限を過ぎたやり直しを先に、新しく追い始めるのは max_new_per_run まで", async () => {
    const cfg = on({ track: { enabled: true, max_new_per_run: 2 } });
    const a = ["a1", "a2", "a3", "a4"].map((id) => article(id));
    const b = bluesky({ fail: [new HttpError(500, "x")] });
    await runTrack(cfg, deps([b], a, at(0))); // a1 は失敗、a2 は成功
    const w = selectWork(loadTrack(), cfg, at(1));
    expect(w.map((x) => [x.articleId, x.isNew])).toEqual([
      ["a1", false],
      ["a3", true],
      ["a4", true],
    ]);
  });

  test("検索の条件を作れない記事・一覧から外れた記事は permanent_error で終え、取り直しの回を作らない", async () => {
    const cfg = on();
    await enqueueTrack([{ articleId: "gone", adoptedAt: T0.toISOString() }], cfg, T0);
    const a = [article("nodate", { publishedAt: null })];
    await runTrack(cfg, deps([bluesky()], a, at(0)));
    const t = loadTrack();
    expect(rounds(t, "nodate")).toEqual(["bluesky#0:permanent_error"]);
    expect(rounds(t, "gone")).toEqual(["bluesky#0:permanent_error"]);
    expect(t.items.every((i) => i.doneAt)).toBe(true);
  });

  test("積んだ時点で有効なサービスに固定する。X は鍵が無いと飛ばし、14 日続いたら終える", async () => {
    const cfg = on({ platforms: { x: { enabled: true } } });
    const x = { ...fakeAdapter(), platform: "x" as const, available: () => ({ ok: false as const, reason: "X_BEARER_TOKEN が未設定です" }) };
    const a = [article("a1")];
    await runTrack(cfg, deps([bluesky(), x], a, at(0)));
    expect(rounds(loadTrack(), "a1")).toEqual(["bluesky#0:success", "x#0:skipped", "bluesky#1:pending", "bluesky#2:pending"]);
    for (let d = 1; d <= NO_KEY_GIVE_UP_DAYS; d++) await runTrack(cfg, deps([bluesky(), x], a, at(d)));
    expect(rounds(loadTrack(), "a1")).toContain("x#0:permanent_error");
    // あとで有効にしたサービスは、すでに積んだ記事には足さない
    const later = on({ platforms: { x: { enabled: true } } });
    await enqueueTrack([{ articleId: "a2", adoptedAt: T0.toISOString() }], parseConfig({ track: { enabled: true } }), T0);
    expect(loadTrack().items.find((i) => i.articleId === "a2")!.platforms).toEqual(["bluesky"]);
    expect(later.platforms.x.enabled).toBe(true);
  });

  test("要求の上限（予算切れ）は飛ばしたとして、次の日にやり直す", async () => {
    const cfg = on();
    const b = bluesky({ fail: [new BudgetError("上限")] });
    await runTrack(cfg, deps([b], [article("a1")], at(0)));
    expect(rounds(loadTrack(), "a1")).toEqual(["bluesky#0:skipped"]);
    await runTrack(cfg, deps([b], [article("a1")], at(1)));
    expect(rounds(loadTrack(), "a1")[0]).toBe("bluesky#0:success");
  });

  test("--force は失敗した回だけ今すぐやり直す。終わった回・先の取り直しはやり直さない", async () => {
    const cfg = on();
    const a = [article("a1"), article("a2")];
    const b = bluesky({ fail: [new HttpError(500, "x")] });
    await runTrack(cfg, deps([b], a, at(0)));
    const r = await runTrack(cfg, deps([b], a, at(0, 1)), { force: true });
    expect(r.results.map((x) => x.articleId)).toEqual(["a1"]);
    expect(b.calls.search).toBe(3);
  });

  test("--dry-run は問い合わせず、何も書かない", async () => {
    const cfg = on();
    const b = bluesky();
    const logs: string[] = [];
    const r = await runTrack(cfg, { ...deps([b], [article("a1")], at(0)), log: (m) => logs.push(m) }, { dryRun: true });
    expect(r.work).toHaveLength(1);
    expect(b.calls.search).toBe(0);
    expect(fs.existsSync(trackFile())).toBe(false);
    expect(logs.join("\n")).toContain("fake?q=https://news.example.test/a/a1");
  });
});

describe("レビューで見つかった抜け", () => {
  test("同時に動いた実行は、ほかの実行が選んだ回を選ばず、選んでいない回に結果を書けない", async () => {
    const cfg = on();
    await enqueueTrack([{ articleId: "a1", adoptedAt: T0.toISOString() }], cfg, T0);
    const t = loadTrack();
    const w = selectWork(t, cfg, at(0));
    claimWork(t, w, "first", at(0));
    saveTrack(t);
    // もう一つの実行からは、印の付いた回は見えない
    expect(selectWork(loadTrack(), cfg, at(0, 1))).toHaveLength(0);
    // 先の実行が初回を終えたあと、遅れて来た結果は 7 日後の回に入らない
    const t2 = loadTrack();
    expect(applyResult(t2, "a1", { platform: "bluesky", round: 0, token: "first" }, { status: "success" }, cfg, at(0), at(0))).toBe(true);
    expect(applyResult(t2, "a1", { platform: "bluesky", round: 0, token: "second" }, { status: "success" }, cfg, at(0), at(0))).toBe(false);
    expect(applyResult(t2, "a1", { platform: "bluesky", round: 1, token: "second" }, { status: "success" }, cfg, at(0), at(0))).toBe(false);
    expect(rounds(t2, "a1")).toEqual(["bluesky#0:success", "bluesky#1:pending", "bluesky#2:pending"]);
    // 止まった実行の印は 6 時間で無視する
    const t3 = loadTrack();
    expect(selectWork(t3, cfg, at(0, 7))).toHaveLength(1);
  });

  test("記事一覧を読んだあとで積まれた記事は、読み直してから判断する（外されたとして終えない）", async () => {
    const cfg = on();
    await enqueueTrack([{ articleId: "late", adoptedAt: T0.toISOString() }], cfg, T0);
    let calls = 0;
    const d = { ...deps([bluesky()], [], at(0)), loadArticles: () => (calls++ === 0 ? [] : [article("late")]) };
    await runTrack(cfg, d);
    expect(rounds(loadTrack(), "late")[0]).toBe("bluesky#0:success");
  });

  test("partial の打ち切りは partial の回数で数え、鍵が無い期間はほかの結果が来たら数え直す", () => {
    const cfg = on();
    const t: TrackFile = { schemaVersion: 1, lastRun: null, items: [] };
    const tok = (n: number) => ({ platform: "bluesky" as const, round: 0, token: `t${n}` });
    const claim = (n: number) => (t.items[0].rounds[0].claim = { token: `t${n}`, at: at(n).toISOString() });
    t.items.push({ articleId: "a1", adoptedAt: T0.toISOString(), source: "articles", platforms: ["bluesky"], rounds: [{ platform: "bluesky", round: 0, dueAt: T0.toISOString(), status: "pending", attempts: 0, lastAttemptAt: null }], doneAt: null });
    const seq: { status: "skipped" | "retryable_error" | "partial" | "no_key"; reason: string }[] = [
      { status: "skipped", reason: "予算" },
      { status: "retryable_error", reason: "5xx" },
      { status: "partial", reason: "展開" },
    ];
    seq.forEach((r, i) => {
      claim(i);
      applyResult(t, "a1", tok(i), r, cfg, at(i), at(i));
    });
    expect(t.items[0].rounds[0].status).toBe("partial");
    claim(3);
    applyResult(t, "a1", tok(3), { status: "no_key", reason: "鍵" }, cfg, at(3), at(3));
    claim(4);
    applyResult(t, "a1", tok(4), { status: "retryable_error", reason: "5xx" }, cfg, at(4), at(4));
    claim(20);
    applyResult(t, "a1", tok(20), { status: "no_key", reason: "鍵" }, cfg, at(20), at(20));
    expect(t.items[0].rounds[0].status).toBe("skipped"); // 鍵が無いのは 20 日目からなので、まだ終えない
  });
});

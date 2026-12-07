import { beforeEach, describe, expect, test } from "bun:test";
import { saveDataset, refreshPost } from "./store/dataset.js";
import { addTombstones } from "./store/tombstones.js";
import { post, resetSns, writeV1Dataset } from "./test-helpers.js";
import { analysisForView, articleDatasets, captureKey, listDatasetsForView, publicSummaryForView } from "./view.js";

beforeEach(resetSns);

const AT = "2026-12-05T00:00:00.000Z";

function writeV2(id: string) {
  const obs = { runId: "r", method: "search" as const, at: AT };
  saveDataset(
    {
      meta: { schemaVersion: 2, id, kind: "keyword", label: "新しい方", articleId: "a1", articleUrl: null, sourceDomain: null, lang: "ja", dataRevision: 1, createdAt: AT, updatedAt: AT, migratedAt: null, runs: [], counts: {} },
      posts: [refreshPost(undefined, post("n1"), obs, "2027-12-05T00:00:00.000Z")],
      engagements: [],
    },
    { changed: false },
  );
}

describe("画面の読み込み", () => {
  test("v1 と v2 のデータセットが両方見られる。v1 は書き換えない", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const dir = writeV1Dataset("kw-v1", [post("1"), post("2", { authorId: "did:plc:bob", refs: [{ type: "reply", targetId: post("1").id, targetAuthorId: "did:plc:alice" }] })]);
    const before = fs.readFileSync(path.join(dir, "meta.json"), "utf8");
    writeV2("kw-v2");
    const list = listDatasetsForView();
    expect(list.map((d) => [d.id, d.version, d.posts])).toEqual([["kw-v2", 2, 1], ["kw-v1", 1, 2]]);
    const v1 = analysisForView("kw-v1")!;
    expect(v1.version).toBe(1);
    expect(v1.analysis.platforms.bluesky!.posts).toBe(2);
    expect(v1.analysis.platforms.bluesky!.observation.legacy).toBe(true);
    expect(v1.analysis.platforms.bluesky!.network.all.edges).toBe(1);
    expect(analysisForView("kw-v2")!.version).toBe(2);
    expect(fs.readFileSync(path.join(dir, "meta.json"), "utf8")).toBe(before);
    expect(fs.existsSync(path.join(dir, "analysis.json"))).toBe(false);
    expect(articleDatasets()).toEqual({ a1: "kw-v2" });
  });

  test("v1 を見せるときも墓標に当たる投稿は出さない", async () => {
    writeV1Dataset("kw-v1", [post("1"), post("2")]);
    await addTombstones([{ kind: "post", platform: "bluesky", id: post("2").id, reason: "deleted", at: AT }]);
    expect(analysisForView("kw-v1")!.analysis.platforms.bluesky!.posts).toBe(1);
  });

  test("撮影用は鍵で引き、ID を含まない集計だけを返す", () => {
    writeV1Dataset("acct-someone-00000000-20261205", [post("1")]);
    const key = captureKey("acct-someone-00000000-20261205");
    expect(publicSummaryForView("nope")).toBeNull();
    const s = publicSummaryForView(key)!;
    expect(JSON.stringify(s)).not.toContain("did:plc");
  });
});

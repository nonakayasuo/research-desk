import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { dataPath } from "@research-desk/shared";
import yaml from "js-yaml";
import { parseConfig } from "../config.js";
import { forget } from "../lifecycle/forget.js";
import { refreshPost, saveDataset, type Dataset } from "../store/dataset.js";
import { migrate } from "../store/migrate.js";
import { codingDir } from "../store/paths.js";
import { post, resetSns, writeV1Coding } from "../test-helpers.js";
import type { FetchedPost } from "../types.js";
import { jevQuestionsHash, loadCodebook, questionHashes } from "./codebook.js";
import { prepareText, type Codebook, type NoulCodebookQuestion } from "./logic.js";
import { renderClassifyReport, usableAnswers, type ReportInput } from "./report.js";
import { runJev } from "./run.js";
import { drawSample } from "./sample.js";
import { importDrafts, loadDrafts, loadJev, loadLabels, loadSample, loadSends, refreshSampleText, saveLabel, saveSample } from "./store.js";

const AT = "2026-12-05T00:00:00.000Z";
const CB: Codebook = {
  id: "cb",
  title: "テスト",
  version: 1,
  questions: {
    about: { type: "noul", label: "対象か", instructions: "対象の話か", criteria: { yes: "はい", no: "いいえ" }, if_no: { stance: "na" } },
    stance: {
      type: "choice",
      label: "立場",
      instructions: "立場は",
      options: { pro: { label: "肯定", criteria: "賛成" }, con: { label: "否定", criteria: "反対" }, na: { label: "対象外", criteria: "対象外" } },
    },
  },
};

function writeCodebook(cb: Codebook) {
  const dir = dataPath("config", "codebooks");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${cb.id}.yaml`), yaml.dump(cb));
}

function dataset(id: string, posts: FetchedPost[], over: { quarantine?: string[]; at?: string } = {}): Dataset {
  const obs = { runId: "r", method: "search" as const, at: over.at ?? AT };
  const ds: Dataset = {
    meta: { schemaVersion: 2, id, kind: "keyword", label: id, articleId: null, articleUrl: null, sourceDomain: null, lang: "ja", dataRevision: 1, createdAt: AT, updatedAt: AT, migratedAt: null, runs: [], counts: {} },
    posts: posts.map((p) => refreshPost(undefined, p, obs, "2027-12-05T00:00:00.000Z")).map((p) => (over.quarantine?.includes(p.id) ? { ...p, lastFetchedAt: null } : p)),
    engagements: [],
  };
  saveDataset(ds, { changed: false });
  return ds;
}

const P = (n: string, text = `これは十分な長さのある本文 ${n} です`, over: Partial<FetchedPost> = {}) => post(n, { text, ...over });
const key = (n: string) => `bluesky:${post(n).id}`;
const VIEW_ON = { subset: null, drafts: true };
const VIEW_OFF = { subset: null, drafts: false };
const ANS = { about: "yes", stance: "pro" };

beforeEach(() => {
  resetSns();
  fs.rmSync(dataPath("config", "codebooks"), { recursive: true, force: true });
  writeCodebook(CB);
});

function setup(n = 4) {
  const ds = dataset("kw-a", Array.from({ length: n }, (_, i) => P(String(i + 1))));
  saveSample(drawSample([ds], { codebook: "cb", n, seed: 1 }));
  return ds;
}

const fakeAsk = (calls: string[]) => async (state: { text: string }) => {
  calls.push(state.text);
  return { response: { answers: { about: { type: "noul" as const, noul: 0.9 }, stance: { type: "choice" as const, choice: "pro", confidence: 0.8 } } }, ms: 5 };
};

describe("標本", () => {
  test("隔離中・短い本文・同じ本文の重複は入れず、入力の順に依らない", () => {
    const posts = [P("1"), P("2"), P("3", "短い"), P("4", "これは十分な長さのある本文 1 です"), P("5")];
    const a = dataset("kw-a", posts, { quarantine: [post("5").id] });
    const s1 = drawSample([a], { codebook: "cb", n: 10, seed: 3, now: new Date(AT) });
    const b = { ...a, posts: [...a.posts].reverse() };
    const s2 = drawSample([b], { codebook: "cb", n: 10, seed: 3, now: new Date(AT) });
    expect(s1.items.map((i) => i.key)).toEqual(s2.items.map((i) => i.key));
    expect(s1.items.map((i) => i.key).sort()).toEqual([key("1"), key("2")].sort());
    expect(s1.items.every((i) => i.textHash && i.authorId)).toBe(true);
  });
});

describe("ラベルと下書き", () => {
  test("下書きを見せた回だけ承認・修正を残す。見せない画面・付け直しには残さない", async () => {
    setup();
    await importDrafts(CB, { [key("1")]: ANS, [key("2")]: ANS, [key("3")]: ANS }, "claude");
    // 下書きを出す画面で、初めて付ける → 承認
    await saveLabel({ cb: CB, coder: "main", key: key("1"), answers: ANS, memo: "", view: VIEW_ON });
    // 直して保存 → 修正
    await saveLabel({ cb: CB, coder: "main", key: key("2"), answers: { about: "yes", stance: "con" }, memo: "", view: VIEW_ON });
    // 下書きを出さない画面 → 何も残さない
    await saveLabel({ cb: CB, coder: "main", key: key("3"), answers: ANS, memo: "", view: VIEW_OFF });
    // 付け直し（前のラベルがある）→ 下書きは出ていないので残さない
    await saveLabel({ cb: CB, coder: "main", key: key("1"), answers: ANS, memo: "", view: VIEW_ON });
    const mine = loadLabels("cb").coders.main;
    expect(mine[key("1")].draftUse).toBeUndefined();
    expect(mine[key("2")].draftUse?.outcome).toBe("edited");
    expect(mine[key("3")].draftUse).toBeUndefined();
    expect(mine[key("3")].view).toEqual(VIEW_OFF);
    expect(mine[key("2")].questionHashes).toEqual(questionHashes(CB));
  });

  test("初めて付けて承認したときは accepted", async () => {
    setup();
    await importDrafts(CB, { [key("1")]: ANS }, "claude");
    await saveLabel({ cb: CB, coder: "main", key: key("1"), answers: ANS, memo: "", view: VIEW_ON });
    expect(loadLabels("cb").coders.main[key("1")].draftUse).toEqual({ by: "claude", createdAt: expect.any(String), outcome: "accepted" });
  });

  test("答えが欠けたラベルは受け付けない", async () => {
    setup();
    await expect(saveLabel({ cb: CB, coder: "main", key: key("1"), answers: { about: "yes" }, memo: "", view: VIEW_OFF })).rejects.toThrow("立場");
  });

  test("定義が変わった問いのラベルは採点から外れ、変わっていない問いは使える", async () => {
    setup();
    await saveLabel({ cb: CB, coder: "main", key: key("1"), answers: ANS, memo: "", view: VIEW_OFF });
    const v2: Codebook = { ...CB, version: 2, questions: { ...CB.questions, stance: { ...CB.questions.stance, instructions: "立場はどれか（書き換え）" } } };
    const input = reportInput(v2);
    expect(usableAnswers(input, "main", "stance").stale.get("definition")).toEqual([key("1")]);
    expect(usableAnswers(input, "main", "about").answers.get(key("1"))).toBe("yes");
    // if_no（採点の規則）を変えると、自動で入る側の問いも変わったとみる
    const v3: Codebook = { ...CB, version: 3, questions: { ...CB.questions, about: { ...(CB.questions.about as NoulCodebookQuestion), if_no: { stance: "con" } } } };
    expect(questionHashes(v3).stance).not.toBe(questionHashes(CB).stance);
    // 定義が変わると、前の下書きも出さない
    await importDrafts(CB, { [key("2")]: ANS }, "claude");
    writeCodebook(v2);
    await saveLabel({ cb: v2, coder: "main", key: key("2"), answers: ANS, memo: "", view: VIEW_ON });
    expect(loadLabels("cb").coders.main[key("2")].draftUse).toBeUndefined();
  });
});

function reportInput(cb: Codebook, over: Partial<ReportInput> = {}): ReportInput {
  return { cb, sample: loadSample("cb")!, labels: loadLabels("cb"), jev: loadJev("cb"), drafts: loadDrafts("cb"), sends: loadSends("cb"), coder: "main", model: "m", ...over };
}

describe("本文が変わったとき", () => {
  test("標本の本文を新しくし、古い本文のラベルと Jev の答えは使わない", async () => {
    setup(2);
    await saveLabel({ cb: CB, coder: "main", key: key("1"), answers: ANS, memo: "", view: VIEW_OFF });
    const calls: string[] = [];
    const cfg = parseConfig({});
    await runJev(CB, loadSample("cb")!.items, cfg, { apiKey: "k", model: "m", ask: fakeAsk(calls) });
    expect(calls).toHaveLength(2);
    // 取り直したら本文が変わっていた
    dataset("kw-b", [P("1", "これは書き換えられた新しい本文です")], { at: "2026-12-06T00:00:00.000Z" });
    expect(refreshSampleText("cb")).toBe(1);
    expect(loadSample("cb")!.items.find((i) => i.key === key("1"))!.text).toBe("これは書き換えられた新しい本文です");
    expect(usableAnswers(reportInput(CB), "main", "about").stale.get("text")).toEqual([key("1")]);
    await runJev(CB, loadSample("cb")!.items, cfg, { apiKey: "k", model: "m", ask: fakeAsk(calls) });
    expect(calls.slice(2)).toEqual(["これは書き換えられた新しい本文です"]);
  });
});

describe("Jev", () => {
  test("取り置きはモデル・問い・本文・前処理が同じときだけ使い、送れないサービスは送らず、送った記録を残す", async () => {
    const ds = dataset("kw-a", [P("1"), P("2"), { ...P("3"), platform: "x", id: "300" } as FetchedPost]);
    saveSample(drawSample([ds], { codebook: "cb", n: 10, seed: 1 }));
    const items = loadSample("cb")!.items;
    const cfg = parseConfig({});
    const calls: string[] = [];
    const r1 = await runJev(CB, items, cfg, { apiKey: "k", model: "m", ask: fakeAsk(calls) });
    expect(r1).toMatchObject({ asked: 2, reused: 0, notAllowed: 1 });
    const r2 = await runJev(CB, items, cfg, { apiKey: "k", model: "m", ask: fakeAsk(calls) });
    expect(r2).toMatchObject({ asked: 0, reused: 2 });
    const r3 = await runJev(CB, items, cfg, { apiKey: "k", model: "m2", ask: fakeAsk(calls) });
    expect(r3.asked).toBe(2);
    const changed: Codebook = { ...CB, questions: { ...CB.questions, about: { ...CB.questions.about, instructions: "別の問い" } } };
    expect((await runJev(changed, items, cfg, { apiKey: "k", model: "m", ask: fakeAsk(calls) })).asked).toBe(2);
    const sends = loadSends("cb");
    expect(sends).toHaveLength(3);
    expect(sends[0]).toMatchObject({ model: "m", fields: ["text"], counts: { bluesky: 2 } });
    expect(JSON.stringify(sends)).not.toContain("did:plc");
    expect(calls.every((t) => t === prepareText(t))).toBe(true);
  });

  test("長い本文は人に見せるのと同じところで切って送る", async () => {
    const long = `これは長い本文です${"あ".repeat(3000)}`;
    const ds = dataset("kw-a", [P("1", long)]);
    saveSample(drawSample([ds], { codebook: "cb", n: 1, seed: 1 }));
    const calls: string[] = [];
    await runJev(CB, loadSample("cb")!.items, parseConfig({}), { apiKey: "k", model: "m", ask: fakeAsk(calls) });
    expect(calls[0]).toBe(prepareText(long));
    expect(calls[0].length).toBe(2000);
  });

  test("v1 から移した答えは、問いと本文が同じなら使い直す", async () => {
    const p = P("1");
    writeV1Coding("cb", [p]);
    const jevFile = path.join(codingDir("cb"), "jev.json");
    const raw = JSON.parse(fs.readFileSync(jevFile, "utf8"));
    fs.writeFileSync(jevFile, JSON.stringify({ ...raw, model: "m", questionsHash: jevQuestionsHash(CB) }));
    await migrate({ apply: true });
    const calls: string[] = [];
    const r = await runJev(CB, loadSample("cb")!.items, parseConfig({}), { apiKey: "k", model: "m", ask: fakeAsk(calls) });
    expect(r).toMatchObject({ asked: 0, reused: 1 });
  });
});

describe("採点", () => {
  test("v1 から移したラベルは、指定しない限り使わず、使うときはレポートに書く", async () => {
    const p = P("1");
    writeV1Coding("cb", [p]);
    await migrate({ apply: true });
    const input = reportInput(CB);
    expect(usableAnswers(input, "main", "about").stale.get("v1")).toBeUndefined(); // v1 のラベルは q1 だけなので about には無い
    const withAbout = loadLabels("cb");
    withAbout.coders.main[key("1")].answers = { about: "yes", stance: "pro" };
    expect(usableAnswers({ ...input, labels: withAbout }, "main", "about").stale.get("v1")).toEqual([key("1")]);
    expect(usableAnswers({ ...input, labels: withAbout, includeV1: true }, "main", "about").answers.get(key("1"))).toBe("yes");
    expect(renderClassifyReport({ ...input, labels: withAbout, includeV1: true })).toContain("v1 から移したラベル");
  });

  test("レポートは今の条件のラベルと答えだけで採点する", async () => {
    setup(3);
    for (const n of ["1", "2", "3"]) await saveLabel({ cb: CB, coder: "main", key: key(n), answers: n === "3" ? { about: "no", stance: "na" } : ANS, memo: "", view: VIEW_OFF });
    await runJev(CB, loadSample("cb")!.items, parseConfig({}), { apiKey: "k", model: "m", ask: fakeAsk([]) });
    const md = renderClassifyReport(reportInput(CB));
    expect(md).toContain("今の定義・本文で付けたラベル 3 件");
    expect(md).toContain("- 件数: 3");
    expect(md).toContain("外部への送信: 1 回・延べ 3 件");
  });
});

describe("削除の依頼", () => {
  test("v2 のラベル・下書き・Jev の答えからも消える", async () => {
    setup(2);
    await importDrafts(CB, { [key("1")]: ANS }, "claude");
    await saveLabel({ cb: CB, coder: "main", key: key("1"), answers: ANS, memo: "", view: VIEW_ON });
    await runJev(CB, loadSample("cb")!.items, parseConfig({}), { apiKey: "k", model: "m", ask: fakeAsk([]) });
    await forget([`bluesky:${post("1").id}`]);
    const dir = codingDir("cb");
    for (const f of ["sample.json", "labels.json", "drafts.json", "jev.json"]) expect(fs.readFileSync(path.join(dir, f), "utf8")).not.toContain(post("1").id);
  });
});

describe("コードブック", () => {
  test("ファイル名と id が違うものや、版の無いものは読まない", () => {
    writeCodebook({ ...CB, id: "other" });
    fs.renameSync(path.join(dataPath("config", "codebooks"), "other.yaml"), path.join(dataPath("config", "codebooks"), "x.yaml"));
    expect(() => loadCodebook("x")).toThrow("ファイル名");
    writeCodebook({ ...CB, id: "nov", version: 0 });
    expect(() => loadCodebook("nov")).toThrow("version");
    expect(loadCodebook("cb").title).toBe("テスト");
  });
});

describe("ラベル付けの画面に渡すもの", () => {
  test("本文と定義だけを渡し、下書きは出す投稿の分だけ。サブセットでは既定で出さない", async () => {
    const { labelView } = await import("./view.js");
    setup(3);
    await importDrafts(CB, { [key("1")]: ANS, [key("2")]: ANS }, "claude");
    await saveLabel({ cb: CB, coder: "main", key: key("2"), answers: ANS, memo: "", view: VIEW_OFF });
    const v = labelView({ codebook: "cb" });
    expect(v.view).toEqual({ subset: null, drafts: true });
    const { refOf } = await import("./view.js");
    const byKey = Object.fromEntries(v.items.map((i) => [i.ref, i]));
    expect(byKey[refOf(key("1"))].draft).toEqual(ANS);
    expect(byKey[refOf(key("2"))].draft).toBeNull(); // 付けたあとは出さない
    expect(byKey[refOf(key("2"))].status).toBe("current");
    const json = JSON.stringify(v);
    for (const bad of ["did:plc", "example.test", "bsky.app/profile", "authorHandle", "metrics"]) expect(json).not.toContain(bad);
    const { saveSubset } = await import("./store.js");
    saveSubset("cb", { name: "blind", createdAt: AT, seed: 1, from: "main:any", keys: [key("1")] });
    const blind = labelView({ codebook: "cb", subset: "blind" });
    expect(blind.view.drafts).toBe(false);
    expect(blind.items.map((i) => i.draft)).toEqual([null]);
  });

  test("v1 の作業データは付けられないと案内する", async () => {
    const { labelView } = await import("./view.js");
    writeV1Coding("cb", [P("1")]);
    expect(labelView({ codebook: "cb" }).notice).toContain("sns:migrate");
  });
});

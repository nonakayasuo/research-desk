import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { LIBRARY_JSON } from "../paths.js";
import { addToShelves, cleanTags, createCollection, deleteCollection, deleteTag, loadLibrary, renameCollection, renameTag, setShelf, shelfOf } from "./collections.js";

describe("コレクションとタグ", () => {
  beforeEach(() => fs.rmSync(LIBRARY_JSON, { force: true }));

  test("ファイルが無ければ空。作る・名前を変える（同じ名前は断る）・消すと入れた記録も外れる", () => {
    expect(loadLibrary()).toEqual({ schemaVersion: 1, collections: [], items: {} });
    const a = createCollection("  卒論  の  先行研究 ");
    expect(a.name).toBe("卒論 の 先行研究");
    const b = createCollection("Methods");
    expect(() => createCollection("methods")).toThrow("もうあります");
    expect(() => createCollection(" ")).toThrow("名前を書いて");
    expect(renameCollection(b.id, "手法").name).toBe("手法");
    expect(() => renameCollection(b.id, "卒論 の 先行研究")).toThrow("もうあります");

    setShelf("p1", { collections: [a.id, b.id, "no-such"], tags: ["x"] });
    expect(shelfOf(loadLibrary(), "p1")).toEqual({ collections: [a.id, b.id], tags: ["x"] });
    deleteCollection(a.id);
    expect(loadLibrary().collections.map((c) => c.name)).toEqual(["手法"]);
    expect(shelfOf(loadLibrary(), "p1").collections).toEqual([b.id]);
  });

  test("タグはそろえて、同じもの（大小無視）は 1 つ。空になった論文の記録は外す", () => {
    expect(cleanTags([" deep  learning ", "Deep Learning", "", "x".repeat(50)])).toEqual(["deep learning", "x".repeat(40)]);
    setShelf("p1", { tags: ["a", "b"] });
    expect(shelfOf(loadLibrary(), "p1")).toEqual({ collections: [], tags: ["a", "b"] });
    setShelf("p1", { tags: [] });
    expect(loadLibrary().items).toEqual({});
  });

  test("タグの名前を変える（同じ名前があればまとめる）・全部から外す", () => {
    setShelf("p1", { tags: ["ML", "nlp"] });
    setShelf("p2", { tags: ["machine learning", "ml"] });
    expect(renameTag("ml", "machine learning")).toBe(2);
    expect(shelfOf(loadLibrary(), "p1").tags).toEqual(["machine learning", "nlp"]);
    expect(shelfOf(loadLibrary(), "p2").tags).toEqual(["machine learning"]);
    expect(deleteTag("Machine Learning")).toBe(2);
    expect(loadLibrary().items).toEqual({ p1: { collections: [], tags: ["nlp"] } });
  });

  test("取り込みのときは今あるものに足す", () => {
    const c = createCollection("Inbox");
    setShelf("p1", { tags: ["a"] });
    addToShelves([
      { paperId: "p1", collections: [c.id], tags: ["b", "A"] },
      { paperId: "p2", collections: [], tags: [] },
    ]);
    expect(shelfOf(loadLibrary(), "p1")).toEqual({ collections: [c.id], tags: ["a", "b"] });
    expect(loadLibrary().items.p2).toBeUndefined();
  });
});

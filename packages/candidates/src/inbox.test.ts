import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "@research-desk/shared";
import { activeRefs, addToInbox, deliveryOf, inboxInfo, inboxRef, loadInbox, pruneInbox, saveInbox, shouldDrop, type InboxFile } from "./inbox.js";

const DAY = 86400_000;
const NOW = new Date("2026-12-13T07:30:00+09:00");
const ago = (d: number) => new Date(NOW.getTime() - d * DAY);

afterEach(() => {
  fs.rmSync(path.join(dataDir(), "candidates"), { recursive: true, force: true });
  fs.rmSync(path.join(dataDir(), "config", "candidates.json"), { force: true });
});

describe("受信箱", () => {
  test("届け先は、書いていなければ Discord（今までの使い方を変えない）", () => {
    expect(deliveryOf({})).toBe("discord");
    expect(deliveryOf({ delivery: "discord" })).toBe("discord");
    expect(deliveryOf({ delivery: "app" })).toBe("app");
  });

  test("同じ候補は二度入れず、期限の内のものだけを残す", () => {
    const f: InboxFile = { schemaVersion: 1, entries: [] };
    expect(addToInbox(f, [{ kind: "paper", key: "doi:10.1/a", id: "p1", title: "A" }], ago(30))).toBe(1);
    expect(addToInbox(f, [{ kind: "paper", key: "doi:10.1/a", id: "p1", title: "A" }, { kind: "news", key: "u:b", id: "n1", title: "B" }], ago(1))).toBe(1);
    const active = activeRefs(f, 28, NOW);
    expect([...active]).toEqual(["news:u:b"]);
    // 期限を過ぎた候補と、受信箱に入れていない未処理は外す
    expect(shouldDrop("paper", "doi:10.1/a", active)).toBe(true);
    expect(shouldDrop("news", "u:b", active)).toBe(false);
    expect(shouldDrop("news", "u:other", active)).toBe(true);
  });

  test("片付け：期限切れと、もう未処理でない（採用・却下した）候補の記録を消す", () => {
    const f: InboxFile = {
      schemaVersion: 1,
      entries: [
        { kind: "paper", key: "a", id: "p1", title: "", at: ago(30).toISOString() },
        { kind: "paper", key: "b", id: "p2", title: "", at: ago(2).toISOString() },
        { kind: "news", key: "c", id: "n1", title: "", at: ago(2).toISOString() },
      ],
    };
    pruneInbox(f, new Set([inboxRef("paper", "a"), inboxRef("paper", "b")]), 28, NOW);
    expect(f.entries.map((e) => e.id)).toEqual(["p2"]);
  });

  test("画面に出す情報：届け先・期限・候補ごとの外れる日時", () => {
    const cfgFile = path.join(dataDir(), "config", "candidates.json");
    fs.mkdirSync(path.dirname(cfgFile), { recursive: true });
    fs.writeFileSync(cfgFile, JSON.stringify({ delivery: "app", adopt_window_days: 7 }));
    const f = loadInbox();
    addToInbox(f, [{ kind: "news", key: "u:b", id: "n1", title: "B" }], ago(2));
    addToInbox(f, [{ kind: "paper", key: "old", id: "p9", title: "古い" }], ago(10));
    saveInbox(f);
    const info = inboxInfo(NOW);
    expect(info.delivery).toBe("app");
    expect(info.windowDays).toBe(7);
    expect(info.until).toEqual({ "news:n1": new Date(ago(2).getTime() + 7 * DAY).toISOString() });
  });
});

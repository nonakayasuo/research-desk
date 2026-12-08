// 候補を画面の受信箱に届ける（docs/gui-design.md §2.4）。
// candidates.json の delivery が "app" のとき、候補の仕事は Discord に送る代わりに、選んだ候補を受信箱（論文・ニュースの「未処理」）に残す。
// どれを受信箱に入れたかは candidates/inbox.json に持つ（論文と記事のファイルは収集のたびに作り直されるので、そこには書かない）。
// 期限（adopt_window_days）を過ぎても選ばなかった候補は、Discord のときと同じく dismissed.json に記録して外す。

import fs from "node:fs";
import { configPath, dataPath, writeFileAtomic } from "@research-desk/shared";

export type Delivery = "app" | "discord";
export type CandidateKind = "paper" | "news";

export type InboxEntry = {
  kind: CandidateKind;
  /** 論文は paperKey、記事は articleKey（収集し直しても変わらない鍵） */
  key: string;
  id: string;
  title: string;
  /** 受信箱に入れた日時 */
  at: string;
};
export type InboxFile = { schemaVersion: 1; entries: InboxEntry[] };

const DAY = 86400_000;

export const inboxFile = () => dataPath("candidates", "inbox.json");

export function loadInbox(): InboxFile {
  try {
    const f = JSON.parse(fs.readFileSync(inboxFile(), "utf8")) as InboxFile;
    if (f && f.schemaVersion === 1 && Array.isArray(f.entries)) return f;
  } catch {
    // 無い・壊れている
  }
  return { schemaVersion: 1, entries: [] };
}

export function saveInbox(f: InboxFile): void {
  writeFileAtomic(inboxFile(), `${JSON.stringify(f, null, 2)}\n`);
}

/** 書いていなければ Discord（今までの使い方を変えない）。新しく始める人の雛形は "app" */
export function deliveryOf(cfg: { delivery?: unknown }): Delivery {
  return cfg.delivery === "app" ? "app" : "discord";
}

const ref = (kind: CandidateKind, key: string) => `${kind}:${key}`;

/** 期限の内にある受信箱の候補 */
export function activeRefs(f: InboxFile, windowDays: number, now: Date): Set<string> {
  const since = now.getTime() - windowDays * DAY;
  return new Set(f.entries.filter((e) => Date.parse(e.at) >= since).map((e) => ref(e.kind, e.key)));
}

/** 受信箱に入れる（もう入っているものは入れ直さない）。入れた数を返す */
export function addToInbox(f: InboxFile, items: Omit<InboxEntry, "at">[], now: Date): number {
  const have = new Set(f.entries.map((e) => ref(e.kind, e.key)));
  let n = 0;
  for (const it of items) {
    if (have.has(ref(it.kind, it.key))) continue;
    f.entries.push({ ...it, at: now.toISOString() });
    have.add(ref(it.kind, it.key));
    n++;
  }
  return n;
}

/**
 * 受信箱の記録を片付ける：期限を過ぎたもの、もう「未処理」でないもの（採用・却下した・外した）を消す。
 * stillNew は、いま未処理の候補（"paper:<key>" / "news:<key>"）
 */
export function pruneInbox(f: InboxFile, stillNew: Set<string>, windowDays: number, now: Date): void {
  const active = activeRefs(f, windowDays, now);
  f.entries = f.entries.filter((e) => active.has(ref(e.kind, e.key)) && stillNew.has(ref(e.kind, e.key)));
}

/** 手元から外す未処理を選ぶ：受信箱で期限の内にあるもの以外 */
export function shouldDrop(kind: CandidateKind, key: string, active: Set<string>): boolean {
  return !active.has(ref(kind, key));
}

export { ref as inboxRef };

/** 画面に出す受信箱の情報。until は候補の id ごとの「外れる日時」 */
export type InboxInfo = { delivery: Delivery; windowDays: number; until: Record<string, string> };

export function inboxInfo(now = new Date()): InboxInfo {
  let cfg: { delivery?: unknown; adopt_window_days?: number } = {};
  try {
    cfg = JSON.parse(fs.readFileSync(configPath("candidates.json"), "utf8"));
  } catch {
    // 設定がまだ無い
  }
  const windowDays = Number(cfg.adopt_window_days ?? 28);
  const since = now.getTime() - windowDays * DAY;
  const until: Record<string, string> = {};
  for (const e of loadInbox().entries) {
    const at = Date.parse(e.at);
    if (at >= since) until[`${e.kind}:${e.id}`] = new Date(at + windowDays * DAY).toISOString();
  }
  return { delivery: deliveryOf(cfg), windowDays, until };
}

// 定期実行の予定（config/schedule.json）と、いつ起動するか（docs/gui-design.md §2.2）。
// 予定のファイルが無ければ、どの仕事も予定では動かさない（launchd で動かしている人の使い方を変えない）。

import fs from "node:fs";
import { dataPath, writeFileAtomic } from "@research-desk/shared";
import { JOBS, type JobDef, type JobId, type ScheduleTime } from "./registry.js";
import type { JobState } from "./state.js";

export type JobSchedule = ScheduleTime & {
  enabled: boolean;
  /** この時刻より前の回は取り戻さない（予定を入れた・変えた時刻） */
  since: string;
};
export type ScheduleFile = { schemaVersion: 1; jobs: Partial<Record<JobId, JobSchedule>> };

/** 予定で起動して失敗したら、この時間あけてやり直す */
export const RETRY_AFTER_MS = 5 * 3600_000;
/** 同じ回で起動する数の上限（最初の 1 回を含む） */
export const MAX_ATTEMPTS = 3;
/** 予定の時刻からこれを過ぎたら、やり直さない */
export const RETRY_WINDOW_MS = 24 * 3600_000;

export const scheduleFile = () => dataPath("config", "schedule.json");

export function loadSchedule(): ScheduleFile {
  try {
    const f = JSON.parse(fs.readFileSync(scheduleFile(), "utf8")) as ScheduleFile;
    if (f && f.schemaVersion === 1 && f.jobs) return f;
  } catch {
    // 無い・壊れている
  }
  return { schemaVersion: 1, jobs: {} };
}

export function saveSchedule(f: ScheduleFile): void {
  writeFileAtomic(scheduleFile(), `${JSON.stringify(f, null, 2)}\n`);
}

/** 画面に出す予定。入れていなければ既定の時刻で「切」 */
export function scheduleFor(def: JobDef, f: ScheduleFile): JobSchedule {
  return f.jobs[def.id] ?? { enabled: false, since: new Date(0).toISOString(), ...def.defaultTime };
}

export function validTime(def: JobDef, t: ScheduleTime): string | null {
  if (!Number.isInteger(t.hour) || t.hour < 0 || t.hour > 23) return "時は 0〜23 で選んでください";
  if (!Number.isInteger(t.minute) || t.minute < 0 || t.minute > 59) return "分は 0〜59 で選んでください";
  if (def.every === "weekly" && (!Number.isInteger(t.weekday) || t.weekday! < 0 || t.weekday! > 6)) return "曜日を選んでください";
  return null;
}

/** now 以前で、いちばん新しい予定の時刻（このパソコンの時計で数える） */
export function latestSlot(def: JobDef, t: ScheduleTime, now: Date): Date {
  const d = new Date(now);
  d.setHours(t.hour, t.minute, 0, 0);
  if (def.every === "weekly") {
    const back = (d.getDay() - (t.weekday ?? 0) + 7) % 7;
    d.setDate(d.getDate() - back);
    if (d > now) d.setDate(d.getDate() - 7);
  } else if (d > now) {
    d.setDate(d.getDate() - 1);
  }
  return d;
}

export type Due = { slot: string; retry: boolean } | null;

/**
 * いま予定で起動すべきか。
 * - 新しい回（前に起動した回より後で、予定を入れたあと）が来ていれば起動する。スリープなどで逃した回も、次に見たときに 1 回だけ
 * - 同じ回で予定から起動して失敗していれば、RETRY_AFTER_MS あけて、MAX_ATTEMPTS 回まで・回の時刻から RETRY_WINDOW_MS のあいだやり直す
 */
export function dueSlot(def: JobDef, s: JobSchedule, j: JobState | undefined, now: Date): Due {
  if (!s.enabled) return null;
  const slot = latestSlot(def, s, now);
  if (slot.getTime() < Date.parse(s.since)) return null;
  const iso = slot.toISOString();
  if (!j || j.lastSlot === null || Date.parse(j.lastSlot) < slot.getTime()) return { slot: iso, retry: false };
  if (j.lastSlot !== iso) return null;
  const r = j.last;
  if (!r || r.trigger !== "schedule" || r.status === "running" || r.status === "success") return null;
  if (j.slotAttempts >= MAX_ATTEMPTS) return null;
  if (now.getTime() - slot.getTime() > RETRY_WINDOW_MS) return null;
  const ended = Date.parse(r.finishedAt ?? r.startedAt);
  return now.getTime() - ended >= RETRY_AFTER_MS ? { slot: iso, retry: true } : null;
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

export function describeTime(def: JobDef, t: ScheduleTime): string {
  const hm = `${t.hour}:${String(t.minute).padStart(2, "0")}`;
  return def.every === "weekly" ? `毎週${WEEKDAYS[t.weekday ?? 0]}曜 ${hm}` : `毎日 ${hm}`;
}

export { JOBS };

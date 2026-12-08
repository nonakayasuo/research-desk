"use server";

import { jobsView, startJob, type JobView, type StartResult } from "@research-desk/jobs/launch";
import { jobDef } from "@research-desk/jobs/registry";
import { loadSchedule, saveSchedule, validTime } from "@research-desk/jobs/schedule";
import { readLogTail } from "@research-desk/jobs/state";

export async function getJobsAction(): Promise<JobView[]> {
  return jobsView();
}

export async function runJobAction(id: string): Promise<StartResult> {
  return startJob(id);
}

export type ScheduleInput = { enabled: boolean; weekday?: number; hour: number; minute: number };

export async function saveScheduleAction(id: string, input: ScheduleInput): Promise<{ ok: boolean; message: string }> {
  const def = jobDef(id);
  if (!def) return { ok: false, message: "その仕事はありません" };
  const time = { hour: Number(input.hour), minute: Number(input.minute), ...(def.every === "weekly" ? { weekday: Number(input.weekday) } : {}) };
  const bad = validTime(def, time);
  if (bad) return { ok: false, message: bad };
  const f = loadSchedule();
  // 予定を入れた・変えたときより前の回は取り戻さない（変えた直後に、過ぎた時刻の分が動き出さないように）
  f.jobs[def.id] = { enabled: !!input.enabled, since: new Date().toISOString(), ...time };
  saveSchedule(f);
  return { ok: true, message: input.enabled ? "予定を保存しました" : "予定を止めました" };
}

/** 回のログの最後の部分。仕事の記録にある回だけ読む */
export async function getLogAction(id: string, runId: string): Promise<string | null> {
  const r = jobsView()
    .find((j) => j.id === id)
    ?.history.find((x) => x.runId === runId);
  return r ? readLogTail(r.log, 300) : null;
}

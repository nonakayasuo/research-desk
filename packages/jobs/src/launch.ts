// 画面のサーバーの側：仕事を起動し、予定の時刻を見て回す（docs/gui-design.md §2.1・§2.2）。
// 仕事そのものは run-job.ts を別のプロセスで起動して任せる。サーバーが止まっても、動いている仕事は最後まで動き、結果を書く。

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dataDir, envKeysFromFiles, isDemo, REPO_ROOT } from "@research-desk/shared";
import { enabledJobs, jobDef, type JobDef, type JobId } from "./registry.js";
import { dueSlot, loadSchedule, scheduleFor, type JobSchedule } from "./schedule.js";
import { emptyJob, isRunning, loadState, settleInterrupted, updateState, type JobState, type RunRecord } from "./state.js";

const RUN_JOB = path.join(REPO_ROOT, "packages", "jobs", "src", "run-job.ts");

/** 仕事を動かす bun。サーバーが Node で動いていても、bun で CLI を動かす */
export function resolveBun(): string | null {
  if (process.env.RESEARCH_DESK_BUN) return process.env.RESEARCH_DESK_BUN;
  if (process.versions.bun) return process.execPath;
  const exe = process.platform === "win32" ? "bun.exe" : "bun";
  const dirs = [...(process.env.PATH ?? "").split(path.delimiter), path.join(os.homedir(), ".bun", "bin")];
  for (const d of dirs) {
    if (!d) continue;
    const f = path.join(d, exe);
    try {
      fs.accessSync(f, fs.constants.X_OK);
      return f;
    } catch {
      // 次を探す
    }
  }
  return null;
}

function spawnRunJob(id: JobId, trigger: "manual" | "schedule"): void {
  const bun = resolveBun();
  if (!bun) throw new Error("Bun が見つかりません。Bun を入れてから、画面を起動し直してください");
  // .env から読んだ鍵は渡さず、仕事の側で .env を読み直させる（画面の設定で鍵を直したあとも、古い値を引き継がない）
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of envKeysFromFiles()) delete env[k];
  // 見本に切り替わるのは画面のサーバーだけ。仕事は自分のデータを読む
  delete env.RESEARCH_DESK_DEMO_AWARE;
  const child = spawn(bun, [RUN_JOB, id, "--trigger", trigger], {
    cwd: REPO_ROOT,
    // 画面と同じデータを使う
    env: { ...env, RESEARCH_DESK_DATA: dataDir() },
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
}

export type StartResult = { ok: boolean; message: string };

/** 「今すぐ動かす」 */
export function startJob(id: string): StartResult {
  const def = jobDef(id);
  if (!def) return { ok: false, message: "その仕事はありません" };
  if (!enabledJobs().includes(def)) return { ok: false, message: "この仕事の機能（SNS など）は切っています。設定の「機能」で入れてから動かしてください" };
  // 見本のあいだは外に問い合わせない（見本の写しに本物の収集を混ぜない）
  if (isDemo()) return { ok: false, message: "見本のデータを見ているあいだは、仕事を動かしません。見本を閉じてから動かしてください" };
  const running = updateState((f) => {
    settleInterrupted(f);
    return isRunning(f.jobs[def.id]);
  });
  if (running) return { ok: false, message: `「${def.label}」はもう動いています` };
  try {
    spawnRunJob(def.id, "manual");
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  return { ok: true, message: `「${def.label}」を始めました` };
}

/** 予定の時刻が来た仕事を起動する。起動したものを返す */
export function tick(now = new Date(), spawnFn: (id: JobId) => void = (id) => spawnRunJob(id, "schedule")): JobId[] {
  // 見本のあいだは、予定の仕事も止めておく（見本を閉じたあとの tick で取り戻す）
  if (isDemo()) return [];
  const sched = loadSchedule();
  const started: JobId[] = [];
  for (const def of enabledJobs()) {
    const s = scheduleFor(def, sched);
    if (!s.enabled) continue;
    const go = updateState((f) => {
      settleInterrupted(f, now);
      const j = f.jobs[def.id];
      // 手で動かしているあいだは待つ（終わったあとの tick で起動する）
      if (isRunning(j)) return false;
      const due = dueSlot(def, s, j, now);
      if (!due) return false;
      const st = (f.jobs[def.id] ??= emptyJob());
      st.slotAttempts = due.retry ? st.slotAttempts + 1 : 1;
      st.lastSlot = due.slot;
      return true;
    });
    if (!go) continue;
    try {
      spawnFn(def.id);
      started.push(def.id);
    } catch (e) {
      console.error(`[jobs] 「${def.label}」を起動できませんでした: ${(e as Error).message}`);
    }
  }
  return started;
}

const TICK_MS = 60_000;
type G = typeof globalThis & { __researchDeskScheduler?: ReturnType<typeof setInterval> };

/** サーバーの起動時に一度だけ呼ぶ（app/instrumentation.ts）。RESEARCH_DESK_SCHEDULER=off なら回さない */
export function startScheduler(): void {
  const g = globalThis as G;
  if (g.__researchDeskScheduler || process.env.RESEARCH_DESK_SCHEDULER === "off") return;
  const run = () => {
    try {
      const s = tick();
      if (s.length) console.log(`[jobs] 予定の仕事を始めました: ${s.join("・")}`);
    } catch (e) {
      console.error(`[jobs] 予定を確かめられませんでした: ${(e as Error).message}`);
    }
  };
  // 起動の直後は画面の準備を先に。逃した回はここで取り戻す
  setTimeout(run, 10_000).unref?.();
  g.__researchDeskScheduler = setInterval(run, TICK_MS);
  g.__researchDeskScheduler.unref?.();
}

/**
 * launchd にも登録されているか（macOS だけ。scripts/schedule.ts のラベル）。
 * ラベルはパソコンに一つなので、別のフォルダに置いた research desk が登録したものは数えない
 * （plist が、このフォルダの中のファイル（run-job.ts など）を動かすものだけ）
 */
export function launchdInstalled(id: JobId): boolean {
  if (process.platform !== "darwin") return false;
  try {
    return plistRunsHere(fs.readFileSync(path.join(os.homedir(), "Library", "LaunchAgents", `dev.research-desk.${id}.plist`), "utf8"));
  } catch {
    return false;
  }
}

/** plist の中身（ProgramArguments など）に、このフォルダの中のファイルのパスがあるか */
export function plistRunsHere(plist: string, root = REPO_ROOT): boolean {
  const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return [...plist.matchAll(/<string>([^<]*)<\/string>/g)].some((m) => m[1].startsWith(xml(`${root}/`)));
}

export type JobView = {
  id: JobId;
  label: string;
  description: string;
  every: JobDef["every"];
  schedule: JobSchedule;
  running: boolean;
  last: RunRecord | null;
  history: RunRecord[];
  launchd: boolean;
};

export function jobsView(): JobView[] {
  const state = updateState((f) => {
    settleInterrupted(f);
    return f;
  });
  const sched = loadSchedule();
  return enabledJobs().map((def) => {
    const j: JobState = state.jobs[def.id] ?? emptyJob();
    return {
      id: def.id,
      label: def.label,
      description: def.describe?.() ?? def.description,
      every: def.every,
      schedule: scheduleFor(def, sched),
      running: isRunning(j),
      last: j.last,
      history: j.history,
      launchd: launchdInstalled(def.id),
    };
  });
}

export { loadState };

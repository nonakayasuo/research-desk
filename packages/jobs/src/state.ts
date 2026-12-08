// 仕事の状態（jobs/state.json）とログ（jobs/logs/<仕事>/）。
// 状態を書くのは、画面のサーバー（予定・起動）と、仕事を包むプロセス（run-job.ts）。どちらも withStateLock の中で読み書きする。

import fs from "node:fs";
import path from "node:path";
import { dataPath, writeFileAtomic } from "@research-desk/shared";
import type { JobId } from "./registry.js";

export type RunStatus = "running" | "success" | "failed" | "interrupted";
export type Trigger = "manual" | "schedule" | "launchd";

export type RunRecord = {
  runId: string;
  trigger: Trigger;
  startedAt: string;
  finishedAt: string | null;
  /** 仕事を包むプロセス（run-job.ts）の pid。生きていれば動いている */
  pid: number | null;
  exitCode: number | null;
  status: RunStatus;
  /** ログの最後の行など、一言の結果 */
  summary: string | null;
  /** jobs/logs/ から見たログのファイル */
  log: string;
};

export type JobState = {
  last: RunRecord | null;
  /** 新しい順。HISTORY_MAX 件まで */
  history: RunRecord[];
  /** 予定で最後に起動した回（その回の予定の時刻） */
  lastSlot: string | null;
  /** lastSlot の回で起動した数（失敗したときのやり直しを含む） */
  slotAttempts: number;
};

export type JobsFile = { schemaVersion: 1; jobs: Partial<Record<JobId, JobState>> };

export const HISTORY_MAX = 20;
export const LOGS_MAX = 20;

export const jobsDir = () => dataPath("jobs");
export const stateFile = () => path.join(jobsDir(), "state.json");
export const logsDir = () => path.join(jobsDir(), "logs");
const lockDir = () => path.join(jobsDir(), ".lock");

export function emptyJob(): JobState {
  return { last: null, history: [], lastSlot: null, slotAttempts: 0 };
}

export function loadState(): JobsFile {
  try {
    const f = JSON.parse(fs.readFileSync(stateFile(), "utf8")) as JobsFile;
    if (f && f.schemaVersion === 1 && f.jobs) return f;
  } catch {
    // 無い・壊れている
  }
  return { schemaVersion: 1, jobs: {} };
}

export function saveState(f: JobsFile): void {
  writeFileAtomic(stateFile(), `${JSON.stringify(f, null, 2)}\n`);
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** 動いているはずの回の持ち主が消えていたら「中断」にする。変えたら true */
export function settleInterrupted(f: JobsFile, now = new Date()): boolean {
  let changed = false;
  for (const j of Object.values(f.jobs)) {
    const r = j?.last;
    if (r && r.status === "running" && (r.pid === null || !alive(r.pid))) {
      r.status = "interrupted";
      r.finishedAt = now.toISOString();
      r.summary = r.summary ?? "途中で止まりました（パソコンの再起動・スリープなど）";
      const h = j!.history.find((x) => x.runId === r.runId);
      if (h) Object.assign(h, r);
      changed = true;
    }
  }
  return changed;
}

export function isRunning(j: JobState | undefined): boolean {
  const r = j?.last;
  return !!r && r.status === "running" && r.pid !== null && alive(r.pid);
}

function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * 状態のファイルを読み書きするあいだのロック。フォルダを作れたものだけが入る。
 * 持ち主のプロセスが消えていれば外す。中ではファイルの読み書きしかしないので、待つのは短い
 */
export function withStateLock<T>(fn: () => T, timeoutMs = 10_000): T {
  const dir = lockDir();
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, "owner"), String(process.pid));
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    let owner = NaN;
    try {
      owner = Number(fs.readFileSync(path.join(dir, "owner"), "utf8"));
    } catch {
      // 書く前の一瞬か、壊れている
    }
    try {
      const old = Date.now() - fs.statSync(dir).mtimeMs > 10_000;
      if ((Number.isInteger(owner) && owner > 0 && !alive(owner)) || (!Number.isInteger(owner) && old)) fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 既に外れた
    }
    if (Date.now() > deadline) throw new Error(`仕事の状態のファイルを、ほかの処理が使っています（${dir}）`);
    sleepSync(50);
  }
  try {
    return fn();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** 状態を読み、fn で変えて書く */
export function updateState<T>(fn: (f: JobsFile) => T): T {
  return withStateLock(() => {
    const f = loadState();
    const out = fn(f);
    saveState(f);
    return out;
  });
}

/** 回の記録を、last と history の両方に入れる（同じ runId は置き換える） */
export function putRecord(f: JobsFile, id: JobId, r: RunRecord): void {
  const j = (f.jobs[id] ??= emptyJob());
  j.last = r;
  const i = j.history.findIndex((x) => x.runId === r.runId);
  if (i >= 0) j.history[i] = { ...r };
  else j.history.unshift({ ...r });
  j.history = j.history.slice(0, HISTORY_MAX);
}

/** 古いログを消して、仕事ごとに LOGS_MAX 件だけ残す */
export function pruneLogs(id: JobId): void {
  const dir = path.join(logsDir(), id);
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter((x) => x.endsWith(".log")).sort();
  } catch {
    return;
  }
  for (const x of files.slice(0, Math.max(0, files.length - LOGS_MAX))) fs.rmSync(path.join(dir, x), { force: true });
}

/** ログのファイル（jobs/logs/ の外は読まない） */
export function logFile(rel: string): string | null {
  const base = path.resolve(logsDir());
  const file = path.resolve(base, rel);
  return file.startsWith(base + path.sep) ? file : null;
}

/** ログの最後の n 行 */
export function readLogTail(rel: string, lines = 200): string | null {
  const file = logFile(rel);
  if (!file) return null;
  try {
    const text = fs.readFileSync(file, "utf8");
    return text.split(/\r?\n/).slice(-lines).join("\n");
  } catch {
    return null;
  }
}

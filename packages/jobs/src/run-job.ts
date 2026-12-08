// 仕事を一つ包んで動かす（docs/gui-design.md §2.1）。画面の「今すぐ動かす」・画面の中の予定・launchd のどれからも、これを通す。
//
//   bun packages/jobs/src/run-job.ts <仕事> [--trigger manual|schedule|launchd]
//
// - 同じ仕事がもう動いていれば、何もせずに終える（同時に一つだけ）
// - 中身の CLI の出力を jobs/logs/<仕事>/ に書き、自分の標準出力にも流す（launchd のログにも残る）
// - 終わったら、結果と一言を jobs/state.json に書く。画面のサーバーが止まっていても記録が残る

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "@research-desk/shared";
import { explainFailure, explainSuccess } from "./explain.js";
import { jobDef, type JobDef } from "./registry.js";
import { isRunning, logsDir, pruneLogs, putRecord, settleInterrupted, updateState, type RunRecord, type Trigger } from "./state.js";

export type RunJobResult = { record: RunRecord | null; skipped: string | null };

function stamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

/**
 * 仕事を動かして、終わるまで待つ。
 * bin・args はテストで中身を差し替えるときだけ渡す（既定は、いま動いている bun でリポジトリのスクリプトを動かす）
 */
export async function runJob(def: JobDef, trigger: Trigger, opts: { bin?: string; args?: string[]; echo?: boolean } = {}): Promise<RunJobResult> {
  const now = new Date();
  const rel = path.join(def.id, `${stamp(now)}-${randomUUID().slice(0, 8)}.log`);
  const record: RunRecord = {
    runId: randomUUID(),
    trigger,
    startedAt: now.toISOString(),
    finishedAt: null,
    pid: process.pid,
    exitCode: null,
    status: "running",
    summary: null,
    log: rel,
  };
  const skipped = updateState((f) => {
    settleInterrupted(f);
    if (isRunning(f.jobs[def.id])) return "もう動いています";
    putRecord(f, def.id, record);
    return null;
  });
  if (skipped) return { record: null, skipped };

  const file = path.join(logsDir(), rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const out = fs.createWriteStream(file, { flags: "a" });
  const echo = opts.echo ?? true;
  out.write(`# ${def.label}（${trigger}）${now.toISOString()}\n`);

  const args = opts.args ?? (trigger === "manual" ? def.manualArgs : def.scheduledArgs);
  let exitCode: number;
  try {
    exitCode = await new Promise<number>((resolve, reject) => {
      const child = spawn(opts.bin ?? process.execPath, args, { cwd: REPO_ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      child.stdout.on("data", (b: Buffer) => {
        out.write(b);
        if (echo) process.stdout.write(b);
      });
      child.stderr.on("data", (b: Buffer) => {
        out.write(b);
        if (echo) process.stderr.write(b);
      });
      const forward = (sig: NodeJS.Signals) => () => child.kill(sig);
      const onTerm = forward("SIGTERM");
      const onInt = forward("SIGINT");
      process.on("SIGTERM", onTerm);
      process.on("SIGINT", onInt);
      child.on("error", reject);
      child.on("close", (code, signal) => {
        process.off("SIGTERM", onTerm);
        process.off("SIGINT", onInt);
        resolve(code ?? (signal ? 1 : 0));
      });
    });
  } catch (e) {
    out.write(`\n起動できませんでした: ${(e as Error).message}\n`);
    exitCode = 1;
  }
  await new Promise<void>((resolve) => out.end(resolve));

  const text = fs.readFileSync(file, "utf8");
  const done: RunRecord = {
    ...record,
    finishedAt: new Date().toISOString(),
    exitCode,
    status: exitCode === 0 ? "success" : "failed",
    summary: exitCode === 0 ? explainSuccess(text) : explainFailure(text),
  };
  updateState((f) => putRecord(f, def.id, done));
  pruneLogs(def.id);
  return { record: done, skipped: null };
}

if (import.meta.main) {
  const [id, ...rest] = process.argv.slice(2);
  const def = id ? jobDef(id) : null;
  if (!def) {
    console.error(`仕事の名前が違います: ${id ?? "（なし）"}`);
    process.exit(2);
  }
  const ti = rest.indexOf("--trigger");
  const trigger = (ti >= 0 ? rest[ti + 1] : "manual") as Trigger;
  if (!["manual", "schedule", "launchd"].includes(trigger)) {
    console.error(`--trigger は manual・schedule・launchd のどれか: ${trigger}`);
    process.exit(2);
  }
  const r = await runJob(def, trigger);
  if (r.skipped) {
    console.log(`[${def.id}] ${r.skipped}。今回は動かしません`);
    process.exit(0);
  }
  process.exit(r.record?.exitCode ?? 1);
}

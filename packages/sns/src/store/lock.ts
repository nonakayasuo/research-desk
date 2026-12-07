// sns/ への書き込みを 1 つのロック（sns/.lock）で直列にする（§3）。
// ロックはフォルダを作れたかどうかで取る（作るのは 1 プロセスだけが成功する）。
// 持ち主のプロセスが消えていたり、長く残っていたりするロックは、止まったプロセスの残りとみなして外す。

import fs from "node:fs";
import path from "node:path";
import { snsRoot } from "./paths.js";
import { sleep } from "../http.js";

const STALE_MS = 30 * 60 * 1000;

let held = 0;

const lockDir = () => path.join(snsRoot(), ".lock");

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

function tryAcquire(): boolean {
  const dir = lockDir();
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  try {
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  // 残りものかどうか
  try {
    const owner = JSON.parse(fs.readFileSync(path.join(dir, "owner.json"), "utf8")) as { pid: number; at: string };
    const old = Date.now() - new Date(owner.at).getTime() > STALE_MS;
    if (!alive(owner.pid) || old) fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // owner.json を書く前の一瞬か、壊れている。作られてから時間がたっていれば外す
    try {
      if (Date.now() - fs.statSync(dir).mtimeMs > 5_000) fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 既に外れた
    }
  }
  return false;
}

/**
 * ロックを取って fn を実行する。同じプロセスの中で入れ子に呼んでもよい（外側のロックをそのまま使う）。
 * fn の中では通信しない（通信はロックの外で済ませ、保存の直前にロックを取る）
 */
export async function withLock<T>(fn: () => T | Promise<T>, opts: { timeoutMs?: number } = {}): Promise<T> {
  if (held > 0) {
    held++;
    try {
      return await fn();
    } finally {
      held--;
    }
  }
  const deadline = Date.now() + (opts.timeoutMs ?? 120_000);
  while (!tryAcquire()) {
    if (Date.now() > deadline) throw new Error(`ほかの処理が SNS のデータを書いています（${lockDir()}）。終わってからやり直してください`);
    await sleep(200);
  }
  held = 1;
  try {
    return await fn();
  } finally {
    held = 0;
    fs.rmSync(lockDir(), { recursive: true, force: true });
  }
}

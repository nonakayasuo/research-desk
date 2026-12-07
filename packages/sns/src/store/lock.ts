// sns/ への書き込みを 1 つのロック（sns/.lock）で直列にする（§3）。
// ロックはフォルダを作れたかどうかで取る（作るのは 1 つだけが成功する）。同じプロセスの中の並行した呼び出しも待たせる。
// 持ち主のプロセスが消えていれば、止まった処理の残りとみなして外す。生きている持ち主のロックは奪わない。

import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sleep } from "../http.js";
import { safeSnsPath, snsRoot } from "./paths.js";

/** いまロックの中で動いているか（本当に入れ子の呼び出しだけを見分ける） */
const inside = new AsyncLocalStorage<string>();

const lockDir = () => path.join(snsRoot(), ".lock");
const ownerFile = () => path.join(lockDir(), "owner.json");

type Owner = { pid: number; token: string; at: string };

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readOwner(): Owner | null {
  const file = safeSnsPath(ownerFile());
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Owner;
  } catch {
    return null;
  }
}

function tryAcquire(token: string): boolean {
  const dir = lockDir();
  safeSnsPath(dir);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  try {
    fs.mkdirSync(dir);
    fs.writeFileSync(ownerFile(), JSON.stringify({ pid: process.pid, token, at: new Date().toISOString() } satisfies Owner));
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  const owner = readOwner();
  if (owner) {
    if (!alive(owner.pid)) fs.rmSync(dir, { recursive: true, force: true });
    return false;
  }
  // owner.json を書く前の一瞬か、壊れている。作られてから時間がたっていれば外す
  try {
    if (Date.now() - fs.statSync(dir).mtimeMs > 10_000) fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // 既に外れた
  }
  return false;
}

/** 自分が取ったロックだけを外す */
function release(token: string): void {
  if (readOwner()?.token === token) fs.rmSync(lockDir(), { recursive: true, force: true });
}

/**
 * ロックを取って fn を実行する。fn の中から withLock を呼んでもよい（外側のロックをそのまま使う）。
 * fn の中では通信しない（通信はロックの外で済ませ、保存の直前にロックを取る）
 */
export async function withLock<T>(fn: () => T | Promise<T>, opts: { timeoutMs?: number } = {}): Promise<T> {
  if (inside.getStore()) return await fn();
  const token = randomUUID();
  const deadline = Date.now() + (opts.timeoutMs ?? 120_000);
  while (!tryAcquire(token)) {
    if (Date.now() > deadline) throw new Error(`ほかの処理が SNS のデータを書いています（${lockDir()}）。終わってからやり直してください`);
    await sleep(100);
  }
  try {
    return await inside.run(token, fn);
  } finally {
    release(token);
  }
}

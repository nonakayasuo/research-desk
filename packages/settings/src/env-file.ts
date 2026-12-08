// 鍵を .env に書く（docs/gui-design.md §2.3）。
// 書き直すのは、その鍵をいま読んでいる .env。どこにも無ければ RESEARCH_DESK_ENV_FILE（無ければリポジトリ直下の .env）に足す。
// コメントやほかの行はそのまま残す。鍵の値は画面に返さない。

import fs from "node:fs";
import { envFiles, envSource, setEnvFromFile, writeFileAtomic } from "@research-desk/shared";

const LINE = (key: string) => new RegExp(`^\\s*${key}\\s*=`);

/** .env に書ける形にする。改行は入れられない。空白や # などを含むときは引用符で囲む */
export function formatEnvValue(v: string): string {
  if (/[\r\n]/.test(v)) throw new Error("改行は入れられません");
  if (!/[\s#"'`$\\]/.test(v)) return v;
  if (!v.includes('"')) return `"${v}"`;
  if (!v.includes("'")) return `'${v}'`;
  throw new Error("「\"」と「'」の両方を含む値は入れられません");
}

/** .env の本文で key の値を置き換える（null なら空にする）。無ければ最後に足す */
export function setEnvLine(text: string, key: string, value: string | null): string {
  const lines = text === "" ? [] : text.split(/\r?\n/);
  if (lines.length && lines.at(-1) === "") lines.pop();
  const line = `${key}=${value === null ? "" : formatEnvValue(value)}`;
  let found = false;
  const out = lines.map((l) => {
    if (l.trimStart().startsWith("#") || !LINE(key).test(l)) return l;
    if (found) return `${key}=`; // 同じ鍵の 2 行目以降は空にする（どちらが効くか迷わないように）
    found = true;
    return line;
  });
  if (!found && value !== null) out.push(line);
  return `${out.join("\n")}\n`;
}

export type KeyWhere = { state: "set"; file: string } | { state: "process" } | { state: "unset" };

/** 鍵がどこで決まっているか。値は返さない */
export function keyWhere(key: string): KeyWhere {
  const s = envSource(key);
  if (s === "process") return { state: "process" };
  if (s) return { state: "set", file: s };
  return { state: "unset" };
}

/** 書き込む先の .env */
export function targetEnvFile(key: string): string {
  const s = envSource(key);
  if (s && s !== "process") return s;
  return envFiles().at(-1)!;
}

function writeFile(file: string, text: string) {
  writeFileAtomic(file, text);
  try {
    fs.chmodSync(file, 0o600); // 自分だけが読めるように
  } catch {
    // Windows など、権限を変えられない環境
  }
}

/** 鍵を書く（value が null なら消す）。書いたファイルを返す */
export function writeEnvKey(key: string, value: string | null): string {
  if (!/^[A-Z][A-Z0-9_]*$/.test(key)) throw new Error(`鍵の名前が違います: ${key}`);
  if (envSource(key) === "process") throw new Error(`${key} は環境変数で決まっているので、ここでは変えられません`);
  if (value !== null) {
    value = value.trim();
    if (!value) throw new Error("値が空です");
    formatEnvValue(value);
  }
  const target = targetEnvFile(key);
  // 消すときは、読む順のどの .env からも消す（後ろのファイルの値が出てこないように）
  const files = value === null ? envFiles() : [target];
  for (const file of files) {
    const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (value === null && !before.split(/\r?\n/).some((l) => !l.trimStart().startsWith("#") && LINE(key).test(l))) continue;
    writeFile(file, setEnvLine(before, key, value));
  }
  setEnvFromFile(key, value, target);
  return target;
}

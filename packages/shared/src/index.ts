// データと設定の置き場所、.env の読み込み。すべてのパッケージがここを通る。
//
// - データ: 環境変数 RESEARCH_DESK_DATA（無ければリポジトリ直下の data/）
//     papers/      papers.json・papers.manual.json・dismissed.json など
//     news/        articles.json・dismissed.json
//     candidates/  posted.json（Discord に送った候補の記録）
//     config/      papers.yaml・guardrails.yaml・jev-labels.yaml・news.yaml・candidates.json
// - 設定: data/config/ に無ければ examples/config/ の雛形を写してから使う（--dry-run のときは写さずに雛形を読む）
// - .env: 優先順は「プロセスの環境変数 → リポジトリ直下の .env → RESEARCH_DESK_ENV_FILE で指した .env」。
//   空の値（OPENROUTER_API_KEY= など）は「書いていない」とみなし、後ろのファイルの値を遮らない

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const EXAMPLES_CONFIG_DIR = path.join(REPO_ROOT, "examples", "config");

function expandHome(p: string): string {
  return p === "~" || p.startsWith("~/") ? path.join(os.homedir(), p.slice(1)) : p;
}

function readEnvFile(file: string): void {
  if (!fs.existsSync(file)) return;
  applyEnvText(fs.readFileSync(file, "utf8"));
}

/** .env の中身を env に足す。既に値がある変数は上書きしない。空の値は書いていないものとして飛ばす */
export function applyEnvText(text: string, env: Record<string, string | undefined> = process.env): void {
  for (const line of text.split(/\r?\n/)) {
    if (line.trimStart().startsWith("#")) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, "$2");
    if (value === "") continue;
    if (env[m[1]] === undefined || env[m[1]] === "") env[m[1]] = value;
  }
}

let envLoaded = false;

/** .env を読む。何度呼んでも 1 回だけ読む */
export function loadEnv(): void {
  if (envLoaded) return;
  envLoaded = true;
  readEnvFile(path.join(REPO_ROOT, ".env"));
  const extra = process.env.RESEARCH_DESK_ENV_FILE;
  if (extra) readEnvFile(path.resolve(REPO_ROOT, expandHome(extra)));
}

/** データの置き場所（絶対パス） */
export function dataDir(): string {
  loadEnv();
  const d = process.env.RESEARCH_DESK_DATA;
  return d ? path.resolve(REPO_ROOT, expandHome(d)) : path.join(REPO_ROOT, "data");
}

export function dataPath(...parts: string[]): string {
  return path.join(dataDir(), ...parts);
}

/** 試運転（--dry-run）では手元のファイルを作らない */
export function isReadOnlyRun(): boolean {
  return process.argv.includes("--dry-run") || process.env.RESEARCH_DESK_READONLY === "1";
}

/** 設定ファイルのパス。data/config/ に無ければ examples/config/ の雛形を写す（試運転では写さずに雛形を返す） */
export function configPath(name: string): string {
  const file = dataPath("config", name);
  if (!fs.existsSync(file)) {
    const example = path.join(EXAMPLES_CONFIG_DIR, name);
    if (fs.existsSync(example) && isReadOnlyRun()) return example;
    if (fs.existsSync(example)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.copyFileSync(example, file);
    }
  }
  return file;
}

/**
 * 一時ファイルに書いてから置き換える。書き込みの途中で止まっても、元のファイルが半端な JSON にならない
 */
export function writeFileAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, file);
}

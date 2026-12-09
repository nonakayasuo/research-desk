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
// - データの置き場所は、環境変数（.env を含む）の RESEARCH_DESK_DATA → 画面の設定（~/.research-desk/settings.json）→ data/ の順

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const EXAMPLES_CONFIG_DIR = path.join(REPO_ROOT, "examples", "config");

function expandHome(p: string): string {
  return p === "~" || p.startsWith("~/") ? path.join(os.homedir(), p.slice(1)) : p;
}

/** .env から読んだ変数と、どのファイルから読んだか（画面の設定で、書き直す先を決めるのに使う） */
const ENV_SOURCES = new Map<string, string>();

function readEnvFile(file: string): void {
  if (!fs.existsSync(file)) return;
  applyEnvText(fs.readFileSync(file, "utf8"), process.env, (key) => ENV_SOURCES.set(key, file));
}

/** .env の中身を env に足す。既に値がある変数は上書きしない。空の値は書いていないものとして飛ばす */
export function applyEnvText(text: string, env: Record<string, string | undefined> = process.env, onSet?: (key: string) => void): void {
  for (const line of text.split(/\r?\n/)) {
    if (line.trimStart().startsWith("#")) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, "$2");
    if (value === "") continue;
    if (env[m[1]] === undefined || env[m[1]] === "") {
      env[m[1]] = value;
      onSet?.(m[1]);
    }
  }
}

/** 読む順の .env（リポジトリ直下 → RESEARCH_DESK_ENV_FILE） */
export function envFiles(): string[] {
  loadEnv();
  const extra = process.env.RESEARCH_DESK_ENV_FILE;
  return [path.join(REPO_ROOT, ".env"), ...(extra ? [path.resolve(REPO_ROOT, expandHome(extra))] : [])];
}

/** 変数をどこから読んだか。.env のファイル、プロセスの環境変数（"process"）、無い（null） */
export function envSource(key: string): string | "process" | null {
  loadEnv();
  const f = ENV_SOURCES.get(key);
  if (f) return f;
  return process.env[key] ? "process" : null;
}

/** 画面の設定で .env を書き直したときに、このプロセスの値も合わせる（value が null なら消す） */
export function setEnvFromFile(key: string, value: string | null, file: string): void {
  if (value === null || value === "") {
    delete process.env[key];
    ENV_SOURCES.delete(key);
  } else {
    process.env[key] = value;
    ENV_SOURCES.set(key, file);
  }
}

/** .env から読んだ変数の名前（子プロセスに渡すときに外し、子が .env を読み直せるようにする） */
export function envKeysFromFiles(): string[] {
  loadEnv();
  return [...ENV_SOURCES.keys()];
}

/** 画面の設定（データの置き場所など）。リポジトリの外、ホームの下に置く */
export type AppSettings = {
  dataDir?: string;
  /** 見本のデータを開いているか（画面のサーバーの中だけで効く） */
  demo?: boolean;
  /** 初めて開いたときの案内を済ませたか */
  welcomed?: boolean;
};

export function appSettingsFile(): string {
  return process.env.RESEARCH_DESK_SETTINGS ? path.resolve(expandHome(process.env.RESEARCH_DESK_SETTINGS)) : path.join(os.homedir(), ".research-desk", "settings.json");
}

export function loadAppSettings(): AppSettings {
  try {
    const s = JSON.parse(fs.readFileSync(appSettingsFile(), "utf8")) as AppSettings;
    return s && typeof s === "object" ? s : {};
  } catch {
    return {};
  }
}

export function saveAppSettings(s: AppSettings): void {
  writeFileAtomic(appSettingsFile(), `${JSON.stringify(s, null, 2)}\n`);
}

// ---- 見本のデータ（docs/gui-design.md §2.5） ----
// 見本を開いているあいだ、画面のサーバーは見本の写し（~/.research-desk/demo-data）を読む。
// CLI や仕事のプロセスは見本に切り替わらない（RESEARCH_DESK_DEMO_AWARE=1 の画面のサーバーだけが見る）

export const DEMO_SOURCE_DIR = path.join(REPO_ROOT, "examples", "demo");

export function demoDataDir(): string {
  return path.join(path.dirname(appSettingsFile()), "demo-data");
}

type DemoGlobal = typeof globalThis & { __researchDeskDemo?: boolean; __researchDeskDirListeners?: Set<() => void> };

/**
 * データの置き場所が切り替わったら呼ぶ関数を登録する。読み込んだときにパスを決める
 * モジュール（papers・news の paths.ts）が、見本を開け閉めしたときにパスを引き直すのに使う
 */
export function onDataDirChange(fn: () => void): void {
  const g = globalThis as DemoGlobal;
  (g.__researchDeskDirListeners ??= new Set()).add(fn);
}

function dataDirChanged(): void {
  for (const fn of (globalThis as DemoGlobal).__researchDeskDirListeners ?? []) fn();
}

/** 見本を開いているか（画面のサーバーの中だけ） */
export function isDemo(): boolean {
  if (process.env.RESEARCH_DESK_DEMO_AWARE !== "1") return false;
  const g = globalThis as DemoGlobal;
  g.__researchDeskDemo ??= !!loadAppSettings().demo;
  return g.__researchDeskDemo;
}

/** 見本を開く。毎回、見本から写し直す（前に触った跡を残さない） */
export function startDemo(): void {
  const dir = demoDataDir();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.cpSync(DEMO_SOURCE_DIR, dir, { recursive: true });
  // 受信箱の期限は入れた日から数えるので、見本の候補は 2 日前に届いたことにする（いつ開いても期限が切れていないように）
  const inbox = path.join(dir, "candidates", "inbox.json");
  try {
    const f = JSON.parse(fs.readFileSync(inbox, "utf8")) as { entries?: { at: string }[] };
    const at = new Date(Date.now() - 2 * 86400_000).toISOString();
    for (const e of f.entries ?? []) e.at = at;
    fs.writeFileSync(inbox, `${JSON.stringify(f, null, 2)}\n`);
  } catch {
    // 見本に受信箱が無い
  }
  saveAppSettings({ ...loadAppSettings(), demo: true });
  (globalThis as DemoGlobal).__researchDeskDemo = true;
  dataDirChanged();
}

export function endDemo(): void {
  saveAppSettings({ ...loadAppSettings(), demo: false });
  (globalThis as DemoGlobal).__researchDeskDemo = false;
  dataDirChanged();
}

/** プロセスの中で最初に読んだ画面の設定を使い続ける（置き場所を変えたら、起動し直したときから使う） */
let settingsAtStart: AppSettings | null = null;

/** データの置き場所を、どこで決めているか */
export function dataDirSource(): "demo" | "env" | "settings" | "default" {
  loadEnv();
  if (isDemo()) return "demo";
  if (process.env.RESEARCH_DESK_DATA) return "env";
  settingsAtStart ??= loadAppSettings();
  return settingsAtStart.dataDir ? "settings" : "default";
}

export { expandHome };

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
  if (isDemo()) return demoDataDir();
  const d = process.env.RESEARCH_DESK_DATA;
  if (d) return path.resolve(REPO_ROOT, expandHome(d));
  settingsAtStart ??= loadAppSettings();
  if (settingsAtStart.dataDir) return path.resolve(expandHome(settingsAtStart.dataDir));
  return path.join(REPO_ROOT, "data");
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
      // 雛形から新しく始めるとき（papers.yaml がまだ無い）は、機能の入り切りも新しく始める人の既定にしておく
      if (name === "papers.yaml") writeNewUserModules();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.copyFileSync(example, file);
    }
  }
  return file;
}

// ---- 機能の入り切り（docs/library-design.md §2） ----
// 核（論文・文献庫・つながり）は常に使う。ニュースと SNS は追加の機能で、切っていれば画面にも仕事にも出さない。

export type Modules = { news: boolean; sns: boolean };
export const MODULE_IDS = ["news", "sns"] as const;
/** 新しく始める人は論文だけ */
export const NEW_USER_MODULES: Modules = { news: false, sns: false };
const ALL_MODULES: Modules = { news: true, sns: true };

export const modulesFile = () => dataPath("config", "modules.json");

/**
 * どの機能を使うか。modules.json があればそれに従う。
 * 無いときは、papers.yaml があれば今までのデータとして全部入り（今の使い方を変えない）、無ければ新しく始める人の既定
 */
export function loadModules(): Modules {
  try {
    const j = JSON.parse(fs.readFileSync(modulesFile(), "utf8")) as Partial<Modules>;
    return { news: j.news === true, sns: j.sns === true };
  } catch {
    return fs.existsSync(dataPath("config", "papers.yaml")) ? { ...ALL_MODULES } : { ...NEW_USER_MODULES };
  }
}

export function saveModules(m: Modules): void {
  writeFileAtomic(modulesFile(), `${JSON.stringify({ news: !!m.news, sns: !!m.sns }, null, 2)}\n`);
}

/** 新しく始めるとき、まだ modules.json が無ければ既定を書く */
export function writeNewUserModules(): void {
  if (!fs.existsSync(modulesFile()) && !fs.existsSync(dataPath("config", "papers.yaml"))) saveModules(NEW_USER_MODULES);
}

/**
 * 一時ファイルに書いてから置き換える。書き込みの途中で止まっても、元のファイルが半端な JSON にならない
 */
export function writeFileAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text, "utf8");
  // Windows では、置き換え先をほかのプロセス（画面のサーバー・ウイルス対策など）が開いていると、
  // rename が EPERM・EACCES・EBUSY で一時的に失敗する。少し待ってやり直す
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (attempt < RENAME_RETRIES && (code === "EPERM" || code === "EACCES" || code === "EBUSY")) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * (attempt + 1));
        continue;
      }
      fs.rmSync(tmp, { force: true });
      throw e;
    }
  }
}

/** 合わせて最大 50+100+…+400 = 1.5 秒待つ */
const RENAME_RETRIES = process.platform === "win32" ? 8 : 0;

// ---- CSV（書き出し。docs/gui-design.md §2.6） ----

export type CsvCell = string | number | boolean | null | undefined;

/**
 * 表を CSV にする（RFC 4180。改行は CRLF、先頭に BOM を付けて Excel でも文字化けしないようにする）。
 * =・+・-・@ で始まる文字列は、表計算ソフトが式として動かさないよう ' を前に付ける（数値の列は触らない）
 */
export function toCsv(header: string[], rows: CsvCell[][]): string {
  const cell = (v: CsvCell): string => {
    if (v == null) return "";
    if (typeof v !== "string") return String(v);
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return `\uFEFF${[header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}

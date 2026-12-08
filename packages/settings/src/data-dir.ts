// データの置き場所（docs/gui-design.md §2.3）。
// 画面で選んだ場所は ~/.research-desk/settings.json に書き、画面を起動し直したときから使う。
// 環境変数（.env を含む）の RESEARCH_DESK_DATA があれば、そちらが決める（画面では変えない）。

import fs from "node:fs";
import path from "node:path";
import { appSettingsFile, dataDir, dataDirSource, envSource, expandHome, loadAppSettings, saveAppSettings } from "@research-desk/shared";

export type DataDirView = {
  /** いま使っている場所 */
  current: string;
  source: ReturnType<typeof dataDirSource>;
  /** 環境変数で決まっているとき、それを書いた .env（プロセスの環境変数なら null） */
  envFile: string | null;
  /** 画面の設定に書いてある場所（起動し直すと使う） */
  saved: string | null;
  settingsFile: string;
};

export function dataDirView(): DataDirView {
  const source = dataDirSource();
  const s = envSource("RESEARCH_DESK_DATA");
  return {
    current: dataDir(),
    source,
    envFile: source === "env" && s && s !== "process" ? s : null,
    saved: loadAppSettings().dataDir ?? null,
    settingsFile: appSettingsFile(),
  };
}

/** 置き場所を確かめて、画面の設定に書く。無ければ作る。書いた絶対パスを返す */
export function saveDataDir(input: string): string {
  if (dataDirSource() === "demo") throw new Error("見本のデータを見ているあいだは、置き場所を変えられません。見本を閉じてから変えてください");
  if (dataDirSource() === "env") throw new Error("データの置き場所は環境変数（.env）の RESEARCH_DESK_DATA で決まっているので、ここでは変えられません");
  const raw = input.trim();
  if (!raw) throw new Error("場所を入れてください");
  const dir = expandHome(raw);
  if (!path.isAbsolute(dir)) throw new Error("「/」（Windows は「C:\\」など）か「~/」から始まる場所を入れてください");
  if (fs.existsSync(dir)) {
    if (!fs.statSync(dir).isDirectory()) throw new Error("その場所はフォルダではありません");
  } else {
    if (!fs.existsSync(path.dirname(dir))) throw new Error(`一つ上のフォルダ（${path.dirname(dir)}）がありません`);
    fs.mkdirSync(dir);
  }
  try {
    fs.accessSync(dir, fs.constants.W_OK);
  } catch {
    throw new Error("そのフォルダには書き込めません");
  }
  const abs = path.resolve(dir);
  saveAppSettings({ ...loadAppSettings(), dataDir: abs });
  return abs;
}

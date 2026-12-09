"use server";

import { dataDirView, saveDataDir, type DataDirView } from "@research-desk/settings/data-dir";
import { writeEnvKey } from "@research-desk/settings/env-file";
import { service, testService, type TestResult } from "@research-desk/settings/keys";
import { saveTheme, type SaveThemeResult, type ThemeForm } from "@research-desk/settings/theme";
import { saveModules, type Modules } from "@research-desk/shared";
import { settingsView, type SettingsView } from "./view";

export async function getSettingsAction(): Promise<SettingsView> {
  return settingsView();
}

type Result = { ok: boolean; message: string };

/** 入れた欄だけ書く。値は返さない */
export async function saveKeysAction(id: string, values: Record<string, string>): Promise<Result> {
  const s = service(id);
  if (!s) return { ok: false, message: "そのサービスはありません" };
  const entries = s.fields.filter((f) => values[f.name]?.trim());
  if (!entries.length) return { ok: false, message: "新しい値を入れてください" };
  try {
    const files = new Set(entries.map((f) => writeEnvKey(f.name, values[f.name])));
    return { ok: true, message: `保存しました（${[...files].join("・")}）` };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export async function clearKeysAction(id: string): Promise<Result> {
  const s = service(id);
  if (!s) return { ok: false, message: "そのサービスはありません" };
  try {
    for (const f of s.fields) writeEnvKey(f.name, null);
    return { ok: true, message: `「${s.label}」の鍵を消しました` };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export async function testKeysAction(id: string, values: Record<string, string>): Promise<TestResult> {
  return testService(id, values);
}

export async function saveThemeAction(form: ThemeForm): Promise<SaveThemeResult> {
  try {
    return saveTheme(form);
  } catch (e) {
    return { ok: false, errors: [(e as Error).message] };
  }
}

export async function saveDataDirAction(dir: string): Promise<Result & { view?: DataDirView }> {
  try {
    const saved = saveDataDir(dir);
    return { ok: true, message: `保存しました。画面を起動し直すと ${saved} を使います`, view: dataDirView() };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

/** 機能（ニュース・SNS）の入り切り（docs/library-design.md §2） */
export async function saveModulesAction(m: Modules): Promise<Result> {
  try {
    saveModules({ news: !!m.news, sns: !!m.sns });
    return { ok: true, message: "保存しました" };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

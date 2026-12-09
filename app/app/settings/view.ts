import { dataDirView, type DataDirView } from "@research-desk/settings/data-dir";
import { SERVICES, serviceStatus, type FieldStatus, type Service } from "@research-desk/settings/keys";
import { loadTheme, type ThemeForm } from "@research-desk/settings/theme";
import { loadModules, type Modules } from "@research-desk/shared";

// 設定の画面に渡すもの（サーバー側で作る）。鍵の値は入れず、どこで決まっているかだけを渡す

export type ServiceView = Service & { status: FieldStatus[] };
export type SettingsView = {
  services: ServiceView[];
  theme: { ok: true; form: ThemeForm } | { ok: false; error: string };
  dataDir: DataDirView;
  modules: Modules;
};

/** 追加の機能だけで使う鍵。その機能を切っていれば鍵の欄にも出さない */
const SERVICE_MODULE: Partial<Record<string, keyof Modules>> = { bluesky: "sns", x: "sns" };

export function settingsView(): SettingsView {
  let theme: SettingsView["theme"];
  try {
    theme = { ok: true, form: loadTheme() };
  } catch (e) {
    theme = { ok: false, error: (e as Error).message };
  }
  const modules = loadModules();
  const services = SERVICES.filter((s) => {
    const m = SERVICE_MODULE[s.id];
    return !m || modules[m];
  });
  return { services: services.map((s) => ({ ...s, status: serviceStatus(s) })), theme, dataDir: dataDirView(), modules };
}


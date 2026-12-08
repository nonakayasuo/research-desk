import { dataDirView, type DataDirView } from "@research-desk/settings/data-dir";
import { SERVICES, serviceStatus, type FieldStatus, type Service } from "@research-desk/settings/keys";
import { loadTheme, type ThemeForm } from "@research-desk/settings/theme";

// 設定の画面に渡すもの（サーバー側で作る）。鍵の値は入れず、どこで決まっているかだけを渡す

export type ServiceView = Service & { status: FieldStatus[] };
export type SettingsView = {
  services: ServiceView[];
  theme: { ok: true; form: ThemeForm } | { ok: false; error: string };
  dataDir: DataDirView;
};

export function settingsView(): SettingsView {
  let theme: SettingsView["theme"];
  try {
    theme = { ok: true, form: loadTheme() };
  } catch (e) {
    theme = { ok: false, error: (e as Error).message };
  }
  return { services: SERVICES.map((s) => ({ ...s, status: serviceStatus(s) })), theme, dataDir: dataDirView() };
}


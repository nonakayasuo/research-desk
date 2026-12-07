import { loadConfig } from "@research-desk/papers/config";
import type { CategoryInfo } from "./CategoryLabels";

/** papers.yaml の categories を読む（サーバー側）。lang=en なら label_en を優先する */
export function loadCategoryInfo(lang: "ja" | "en" = "ja"): CategoryInfo {
  let cats: Record<string, { label?: string; label_en?: string }> = {};
  try {
    cats = loadConfig().categories ?? {};
  } catch {
    // 設定がまだ無いときは ID のまま出す
  }
  return {
    labels: Object.fromEntries(Object.entries(cats).map(([id, c]) => [id, (lang === "en" ? c.label_en : undefined) ?? c.label ?? id])),
    order: Object.keys(cats),
  };
}

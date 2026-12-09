import path from "node:path";
import { configPath, dataPath, onDataDirChange } from "@research-desk/shared";

// 見本を開け閉めしたときに引き直す（papers の paths.ts と同じ）
export let NEWS_DIR = "";
export let ARTICLES_JSON = "";
export let DISMISSED_JSON = "";
export let CONFIG_YAML = "";

function resolvePaths(): void {
  NEWS_DIR = dataPath("news");
  ARTICLES_JSON = path.join(NEWS_DIR, "articles.json");
  DISMISSED_JSON = path.join(NEWS_DIR, "dismissed.json");
  CONFIG_YAML = configPath("news.yaml");
}
resolvePaths();
onDataDirChange(resolvePaths);

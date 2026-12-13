import path from "node:path";
import { fileURLToPath } from "node:url";
import { configPath, dataPath, onDataDirChange } from "@research-desk/shared";

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
export const COLLECTOR_ROOT = path.resolve(SRC_DIR, "..");

// 置き場所の下のパスは let にして、見本を開け閉めしたときに引き直す（ES モジュールの export は読み込んだ側にも新しい値が見える）
export let PAPERS_DIR = "";
export let PAPERS_JSON = "";
export let DISMISSED_JSON = "";
export let PAPERS_MANUAL_JSON = "";
export let REJECTED_SAMPLE_JSON = "";
export let BIBLIOGRAPHY_MD = "";
export let VALIDATE_REPORT_MD = "";
export let CONFIG_YAML = "";
export let GUARDRAILS_YAML = "";
export let JEV_LABELS_YAML = "";
export let NETWORK_JSON = "";
export let NETWORK_CACHE_JSON = "";
/** コレクションとタグ（docs/library-design.md §3） */
export let LIBRARY_JSON = "";
/** 参考文献・被引用をたどった結果の取り置き（docs/library-design.md §4） */
export let SNOWBALL_JSON = "";
/** 追いかけている著者・掲載誌（docs/library-design.md §4） */
export let FOLLOWS_JSON = "";

function resolvePaths(): void {
  PAPERS_DIR = dataPath("papers");
  PAPERS_JSON = path.join(PAPERS_DIR, "papers.json");
  DISMISSED_JSON = path.join(PAPERS_DIR, "dismissed.json");
  PAPERS_MANUAL_JSON = path.join(PAPERS_DIR, "papers.manual.json");
  REJECTED_SAMPLE_JSON = path.join(PAPERS_DIR, "rejected-sample.json");
  BIBLIOGRAPHY_MD = path.join(PAPERS_DIR, "bibliography.md");
  VALIDATE_REPORT_MD = path.join(PAPERS_DIR, "validate-report.md");
  CONFIG_YAML = configPath("papers.yaml");
  GUARDRAILS_YAML = configPath("guardrails.yaml");
  JEV_LABELS_YAML = configPath("jev-labels.yaml");
  NETWORK_JSON = path.join(PAPERS_DIR, "network.json");
  NETWORK_CACHE_JSON = path.join(PAPERS_DIR, "network-cache.json");
  LIBRARY_JSON = path.join(PAPERS_DIR, "library.json");
  SNOWBALL_JSON = path.join(PAPERS_DIR, "snowball.json");
  FOLLOWS_JSON = path.join(PAPERS_DIR, "follows.json");
}
resolvePaths();
onDataDirChange(resolvePaths);

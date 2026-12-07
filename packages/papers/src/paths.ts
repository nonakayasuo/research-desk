import path from "node:path";
import { fileURLToPath } from "node:url";
import { configPath, dataPath } from "@research-desk/shared";

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
export const COLLECTOR_ROOT = path.resolve(SRC_DIR, "..");
export const PAPERS_DIR = dataPath("papers");
export const PAPERS_JSON = path.join(PAPERS_DIR, "papers.json");
export const DISMISSED_JSON = path.join(PAPERS_DIR, "dismissed.json");
export const PAPERS_MANUAL_JSON = path.join(PAPERS_DIR, "papers.manual.json");
export const REJECTED_SAMPLE_JSON = path.join(PAPERS_DIR, "rejected-sample.json");
export const BIBLIOGRAPHY_MD = path.join(PAPERS_DIR, "bibliography.md");
export const VALIDATE_REPORT_MD = path.join(PAPERS_DIR, "validate-report.md");
export const CONFIG_YAML = configPath("papers.yaml");
export const GUARDRAILS_YAML = configPath("guardrails.yaml");
export const JEV_LABELS_YAML = configPath("jev-labels.yaml");
export const NETWORK_JSON = path.join(PAPERS_DIR, "network.json");
export const NETWORK_CACHE_JSON = path.join(PAPERS_DIR, "network-cache.json");

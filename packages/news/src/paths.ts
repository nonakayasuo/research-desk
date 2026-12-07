import path from "node:path";
import { configPath, dataPath } from "@research-desk/shared";

export const NEWS_DIR = dataPath("news");
export const ARTICLES_JSON = path.join(NEWS_DIR, "articles.json");
export const DISMISSED_JSON = path.join(NEWS_DIR, "dismissed.json");
export const CONFIG_YAML = configPath("news.yaml");

import fs from "node:fs";
import yaml from "js-yaml";
import type { NewsConfig } from "./types.js";
import { CONFIG_YAML } from "./paths.js";

export function loadConfig(path = CONFIG_YAML): NewsConfig {
  const raw = fs.readFileSync(path, "utf8");
  return yaml.load(raw) as NewsConfig;
}

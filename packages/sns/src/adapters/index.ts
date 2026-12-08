import type { SnsConfig } from "../config.js";
import { blueskyAdapter } from "./bluesky.js";
import { xAdapter } from "./x.js";
import type { Adapter } from "./types.js";

/**
 * 使えるアダプタ。Bluesky と X（既定で無効・有料）。
 * YouTube は規約の条件の確認が済むまで移さない（docs/sns-design.md §6・§11）
 */
export function createAdapters(cfg: SnsConfig, env: Record<string, string | undefined> = process.env): Adapter[] {
  return [blueskyAdapter(cfg.platforms.bluesky, env), xAdapter(cfg.platforms.x, env)];
}

export const NOT_PORTED_YET = ["youtube"] as const;

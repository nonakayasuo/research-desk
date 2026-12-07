import type { SnsConfig } from "../config.js";
import { blueskyAdapter } from "./bluesky.js";
import type { Adapter } from "./types.js";

/**
 * 使えるアダプタ。この版で移したのは Bluesky だけ。
 * X・YouTube は既定で無効で、それぞれを有効にする PR で移す（docs/sns-design.md §10）
 */
export function createAdapters(cfg: SnsConfig, env: Record<string, string | undefined> = process.env): Adapter[] {
  return [blueskyAdapter(cfg.platforms.bluesky, env)];
}

export const NOT_PORTED_YET = ["x", "youtube"] as const;

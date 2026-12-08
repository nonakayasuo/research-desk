import fs from "node:fs";
import yaml from "js-yaml";
import { configPath } from "@research-desk/shared";
import { METRIC_NAMES } from "./analysis/metrics.js";
import { PLATFORMS, type Platform } from "./types.js";

export type SnsConfig = {
  platforms: {
    bluesky: { enabled: boolean; service: string; public_api: string; search_api?: string; retention_days: number };
    x: { enabled: boolean; api: string; retention_days: number; budget?: { max_requests_per_run: number } };
    youtube: { enabled: boolean; api: string; retention_days: number; budget?: { search_calls_per_day: number; units_per_day: number } };
  };
  defaults: { lang: string; days: number; limit: number; expand_top: number; expand_limit: number };
  keywords: string[];
  track: { enabled: boolean; max_new_per_run: number; recheck_after_days: number[] };
  classify: { external_send: Platform[] };
  frameworks: { id: string; label: string; metric: string; papers: string[] }[];
};

export const DEFAULT_CONFIG: SnsConfig = {
  platforms: {
    bluesky: {
      enabled: true,
      service: "https://bsky.social",
      public_api: "https://public.api.bsky.app",
      search_api: "https://api.bsky.app",
      retention_days: 365,
    },
    x: { enabled: false, api: "https://api.x.com/2", retention_days: 30, budget: { max_requests_per_run: 50 } },
    youtube: { enabled: false, api: "https://www.googleapis.com/youtube/v3", retention_days: 30 },
  },
  defaults: { lang: "ja", days: 7, limit: 300, expand_top: 20, expand_limit: 100 },
  keywords: [],
  track: { enabled: false, max_new_per_run: 5, recheck_after_days: [7, 28] },
  classify: { external_send: ["bluesky"] },
  frameworks: [],
};

/** 本文を外部（Jev）に送ってはいけないサービス（§6） */
const NEVER_SEND: Platform[] = ["x", "youtube"];

type Partial2<T> = { [K in keyof T]?: T[K] extends object ? (T[K] extends unknown[] ? T[K] : Partial2<T[K]>) : T[K] };

/** yaml の中身を既定値に重ねて、おかしな値は理由つきで止める */
export function parseConfig(raw: unknown): SnsConfig {
  const r = (raw ?? {}) as Partial2<SnsConfig>;
  const cfg: SnsConfig = {
    platforms: {
      bluesky: { ...DEFAULT_CONFIG.platforms.bluesky, ...r.platforms?.bluesky },
      x: { ...DEFAULT_CONFIG.platforms.x, ...r.platforms?.x } as SnsConfig["platforms"]["x"],
      youtube: { ...DEFAULT_CONFIG.platforms.youtube, ...r.platforms?.youtube } as SnsConfig["platforms"]["youtube"],
    },
    defaults: { ...DEFAULT_CONFIG.defaults, ...r.defaults },
    keywords: r.keywords ?? DEFAULT_CONFIG.keywords,
    track: { ...DEFAULT_CONFIG.track, ...r.track },
    classify: { ...DEFAULT_CONFIG.classify, ...r.classify },
    frameworks: r.frameworks ?? DEFAULT_CONFIG.frameworks,
  };
  for (const p of PLATFORMS) {
    const days = cfg.platforms[p].retention_days;
    if (!Number.isInteger(days) || days <= 0) throw new Error(`sns.yaml: platforms.${p}.retention_days は 1 以上の整数にしてください（${days}）`);
  }
  for (const p of cfg.classify.external_send) {
    if (!PLATFORMS.includes(p)) throw new Error(`sns.yaml: classify.external_send に知らないサービスがあります（${p}）`);
    if (NEVER_SEND.includes(p)) throw new Error(`sns.yaml: ${p} の本文は外部に送れません（classify.external_send から外してください）`);
  }
  if (!Array.isArray(cfg.frameworks)) throw new Error("sns.yaml: frameworks はリストにしてください");
  for (const f of cfg.frameworks) {
    if (!f || typeof f.id !== "string" || typeof f.label !== "string" || !f.id || !f.label) throw new Error("sns.yaml: frameworks の各項目には id と label を書いてください");
    f.papers ??= [];
    if (!Array.isArray(f.papers) || f.papers.some((p) => typeof p !== "string")) throw new Error(`sns.yaml: frameworks の ${f.id} の papers は DOI か URL のリストにしてください`);
    if (!METRIC_NAMES.has(f.metric)) throw new Error(`sns.yaml: frameworks の ${f.id} の metric「${f.metric}」は指標の登録表にありません（analysis/metrics.ts）`);
  }
  return cfg;
}

export function loadConfig(file = configPath("sns.yaml")): SnsConfig {
  return parseConfig(fs.existsSync(file) ? yaml.load(fs.readFileSync(file, "utf8")) : {});
}

const DAY = 24 * 60 * 60 * 1000;

/** 期限 = 取得した日時 + サービスの保持日数 */
export function expiryFrom(cfg: SnsConfig, platform: Platform, fetchedAt: string): string {
  return new Date(new Date(fetchedAt).getTime() + cfg.platforms[platform].retention_days * DAY).toISOString();
}

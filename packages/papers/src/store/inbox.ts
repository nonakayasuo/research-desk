/**
 * 論文アプリ（web の /papers）が読む一覧データと、設定パネルの読み書き。
 * 状態の変更とメモの追記は store/status.ts の updatePaper が担う。
 *
 * 使うデータ:
 *  - papers.json    … 論文の SSOT
 *  - config.yaml    … 収集設定（設定パネルから更新する）
 */
import fs from "node:fs";
import yaml from "js-yaml";
import { CONFIG_YAML, PAPERS_JSON } from "../paths.js";
import { loadPapersFile } from "./merge.js";
import { loadLibrary, shelfOf, type Collection } from "./collections.js";
import { classifyVenue } from "../validate/venue-tier.js";
import { isBlocklisted } from "../validate/preprint.js";
import { loadGuardrails } from "../config.js";
import { normalizePaper } from "../types.js";
import type { CollectorConfig, Paper } from "../types.js";

export type PaperView = Paper & {
  /** 査読の有無と掲載先の水準 */
  venueVerdict: ReturnType<typeof classifyVenue>;
  /** guardrails.yaml の blocklist に該当する。未処理には出さない */
  blocked: boolean;
  /** 入れたコレクションの ID（papers/library.json） */
  collections: string[];
  /** 付けたタグ */
  tags: string[];
};

export type CollectorSettings = {
  min_relevance_score: number;
  per_query: number;
  min_priority: number;
};

export type PapersState = {
  papers: PaperView[];
  settings: CollectorSettings;
  /** コレクション（作った順） */
  collections: Collection[];
};

function loadConfig(): CollectorConfig {
  return yaml.load(fs.readFileSync(CONFIG_YAML, "utf8")) as CollectorConfig;
}

function settingsOf(cfg: CollectorConfig): CollectorSettings {
  return {
    min_relevance_score: cfg.limits?.min_relevance_score ?? 2,
    per_query: cfg.limits?.per_query ?? 25,
    min_priority: cfg.recommendation?.min_priority ?? 35,
  };
}

export function buildPapersState(): PapersState {
  const guardrails = loadGuardrails();
  const lib = loadLibrary();
  const papers = loadPapersFile(PAPERS_JSON).papers.map((raw): PaperView => {
    const p = normalizePaper(raw);
    return { ...p, venueVerdict: classifyVenue(p, guardrails), blocked: isBlocklisted(p, guardrails), ...shelfOf(lib, p.id) };
  });
  return { papers, settings: settingsOf(loadConfig()), collections: lib.collections };
}

/** 推薦の優先度下限を変えたとき何件残るか（設定パネルのプレビュー用） */
export function previewPriority(minPriority: number): { kept: number; total: number } {
  const papers = loadPapersFile(PAPERS_JSON).papers;
  const kept = papers.filter((p) => (p.priorityScore ?? 0) >= minPriority).length;
  return { kept, total: papers.length };
}

/** config.yaml の該当キーだけ差し替えて書き戻す（コメントは失われる）。 */
export function saveCollectorSettings(patch: Partial<CollectorSettings>): CollectorSettings {
  const cfg = loadConfig();
  cfg.limits = cfg.limits ?? { per_query: 25, min_relevance_score: 2 };
  cfg.recommendation = cfg.recommendation ?? {
    top_percent: 15,
    min_cited_by: 3,
    min_priority: 35,
  };
  if (Number.isFinite(patch.min_relevance_score)) {
    cfg.limits.min_relevance_score = patch.min_relevance_score!;
  }
  if (Number.isFinite(patch.per_query)) cfg.limits.per_query = patch.per_query!;
  if (Number.isFinite(patch.min_priority)) {
    cfg.recommendation.min_priority = patch.min_priority!;
  }
  fs.writeFileSync(CONFIG_YAML, yaml.dump(cfg, { lineWidth: 100 }), "utf8");
  return settingsOf(cfg);
}

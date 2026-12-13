import fs from "node:fs";
import yaml from "js-yaml";
import type { CollectorConfig, GuardrailsConfig } from "./types.js";
import { CONFIG_YAML, GUARDRAILS_YAML } from "./paths.js";

export function loadConfig(): CollectorConfig {
  const raw = fs.readFileSync(CONFIG_YAML, "utf8");
  return yaml.load(raw) as CollectorConfig;
}

const DEFAULT_GUARDRAILS: GuardrailsConfig = {
  enrich: {
    title_similarity_min: 0.85,
    arxiv_year_tolerance: 1,
    year_hint_tolerance: 0,
    prefer_doi: true,
  },
  metrics: {
    max_fwci: 50,
    max_cited_by: 500,
    max_priority_score: 200,
  },
  preprint: {
    sources: ["arxiv"],
    recency_weight: 1.0,
    relevance_weight: 1.0,
  },
  recommendation: {
    preprint_max_in_top_percent: 5,
    require_valid_enrich: false,
  },
  blocklist: {
    ids: [],
    title_patterns: [],
  },
  venues: { notable: [] },
};

export function loadGuardrails(): GuardrailsConfig {
  if (!fs.existsSync(GUARDRAILS_YAML)) return DEFAULT_GUARDRAILS;
  const raw = fs.readFileSync(GUARDRAILS_YAML, "utf8");
  const loaded = yaml.load(raw) as Partial<GuardrailsConfig>;
  return {
    enrich: { ...DEFAULT_GUARDRAILS.enrich, ...loaded.enrich },
    metrics: { ...DEFAULT_GUARDRAILS.metrics, ...loaded.metrics },
    preprint: { ...DEFAULT_GUARDRAILS.preprint, ...loaded.preprint },
    recommendation: {
      ...DEFAULT_GUARDRAILS.recommendation,
      ...loaded.recommendation,
    },
    blocklist: { ...DEFAULT_GUARDRAILS.blocklist, ...loaded.blocklist },
    venues: { notable: loaded.venues?.notable ?? DEFAULT_GUARDRAILS.venues?.notable ?? [] },
  };
}

/** 論文の検索語が 1 つでもあるか（OpenAlex か arXiv）。無いまま集めると何も集まらない */
export function hasPaperQueries(cfg: Pick<CollectorConfig, "queries">): boolean {
  return Object.values(cfg.queries ?? {}).some(
    (q) => (q?.openalex?.length ?? 0) + (q?.arxiv?.length ?? 0) + (q?.pubmed?.length ?? 0) + (q?.crossref?.length ?? 0) + (q?.semanticscholar?.length ?? 0) > 0,
  );
}

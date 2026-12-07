import type { CollectorConfig, GuardrailsConfig, Paper } from "../types.js";
import { isBlocklisted, isPreprint } from "../validate/preprint.js";

const CURRENT_YEAR = new Date().getFullYear();

function recencyBonus(year: number | null): number {
  const y = year ?? CURRENT_YEAR - 10;
  const age = CURRENT_YEAR - y;
  if (age <= 1) return 18;
  if (age <= 3) return 12;
  if (age <= 5) return 6;
  return 0;
}

function relevanceBonus(p: Paper, guardrails: GuardrailsConfig): number {
  const score = p.relevanceScore ?? 0;
  return score * 4 * guardrails.preprint.relevance_weight;
}

function capMetrics(
  cited: number,
  fwci: number,
  guardrails: GuardrailsConfig,
): { cited: number; fwci: number; capped: boolean } {
  const maxCited = guardrails.metrics.max_cited_by;
  const maxFwci = guardrails.metrics.max_fwci;
  const capped =
    cited > maxCited || fwci > maxFwci;
  return {
    cited: Math.min(cited, maxCited),
    fwci: Math.min(fwci, maxFwci),
    capped,
  };
}

/** 読む優先度スコア（OpenAlex 被引用数・FWCI・ジャーナル指標・新しさ） */
export function computePriorityScore(
  p: Paper,
  guardrails?: GuardrailsConfig,
): number {
  const g = guardrails ?? defaultGuardrails();

  if (isPreprint(p, g)) {
    const raw =
      recencyBonus(p.year) * g.preprint.recency_weight + relevanceBonus(p, g);
    return Math.round(Math.min(raw, g.metrics.max_priority_score));
  }

  const citedRaw = p.citedByCount ?? 0;
  const fwciRaw = p.fwci ?? 0;
  const { cited, fwci, capped } = capMetrics(citedRaw, fwciRaw, g);
  const jCit = p.journalCitedness ?? 0;
  const manualBoost = p.source === "manual" ? 25 : 0;

  let score = Math.round(
    Math.log10(cited + 1) * 22 +
      fwci * 12 +
      Math.min(jCit, 40) * 0.8 +
      recencyBonus(p.year) +
      manualBoost,
  );

  if (capped && !p.qualityFlags.includes("metrics_capped")) {
    // flag applied in validateAllPapers
  }

  return Math.min(score, g.metrics.max_priority_score);
}

function defaultGuardrails(): GuardrailsConfig {
  return {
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
  };
}

export function applyRecommendations(
  papers: Paper[],
  config?: CollectorConfig["recommendation"],
  guardrails?: GuardrailsConfig,
): Paper[] {
  const g = guardrails ?? defaultGuardrails();
  const topPercent = config?.top_percent ?? 15;
  const minCited = config?.min_cited_by ?? 3;
  const minPriority = config?.min_priority ?? 35;

  const scored = papers.map((p) => {
    const flags = [...p.qualityFlags];
    const citedRaw = p.citedByCount ?? 0;
    const fwciRaw = p.fwci ?? 0;
    if (
      citedRaw > g.metrics.max_cited_by ||
      fwciRaw > g.metrics.max_fwci
    ) {
      if (!flags.includes("metrics_capped")) flags.push("metrics_capped");
    }
    if (isBlocklisted(p, g) && !flags.includes("blocklisted")) {
      flags.push("blocklisted");
    }
    if (isPreprint(p, g) && !flags.includes("preprint")) {
      flags.push("preprint");
    }

    return {
      ...p,
      qualityFlags: flags,
      priorityScore: computePriorityScore({ ...p, qualityFlags: flags }, g),
    };
  });

  const autoPapers = scored.filter(
    (p) => p.source !== "manual" && !isBlocklisted(p, g),
  );
  const sorted = [...autoPapers].sort(
    (a, b) => (b.priorityScore ?? 0) - (a.priorityScore ?? 0),
  );

  const topN = Math.max(3, Math.ceil(sorted.length * (topPercent / 100)));
  const preprintCap = Math.max(
    1,
    Math.ceil(sorted.length * (g.recommendation.preprint_max_in_top_percent / 100)),
  );

  const topKeys = new Set<string>();
  let preprintInTop = 0;

  for (const p of sorted) {
    if (topKeys.size >= topN) break;
    if (isPreprint(p, g)) {
      if (preprintInTop >= preprintCap) continue;
      preprintInTop += 1;
    }
    topKeys.add(`${p.id}:${p.title}`);
  }

  return scored.map((p) => {
    if (isBlocklisted(p, g)) {
      return { ...p, recommended: false };
    }

    const byRank = topKeys.has(`${p.id}:${p.title}`);
    const byThreshold =
      !isPreprint(p, g) &&
      (p.citedByCount ?? 0) >= minCited &&
      (p.priorityScore ?? 0) >= minPriority;
    const recommended =
      p.source === "manual" || byRank || byThreshold;

    return { ...p, recommended };
  });
}

export function enrichPaperMetrics(
  p: Paper,
  guardrails?: GuardrailsConfig,
): Paper {
  return {
    ...p,
    priorityScore: computePriorityScore(p, guardrails),
  };
}

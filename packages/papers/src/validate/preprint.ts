import type { GuardrailsConfig, Paper } from "../types.js";

export function isPreprintSource(
  p: Paper,
  guardrails?: GuardrailsConfig,
): boolean {
  const sources = guardrails?.preprint?.sources ?? ["arxiv"];
  if (!sources.includes(p.source)) return false;
  if (p.source === "arxiv") return true;
  const venue = (p.venue ?? "").toLowerCase();
  return venue.includes("arxiv");
}

export function isEnrichedPublished(p: Paper): boolean {
  const venue = (p.venue ?? "").toLowerCase();
  if (!venue || venue.includes("arxiv")) return false;
  return (p.citedByCount ?? 0) > 0 || p.doi != null;
}

/** Preprint if source is in guardrails preprint sources (default: arxiv). */
export function isPreprint(
  p: Paper,
  guardrails?: GuardrailsConfig,
): boolean {
  if (p.source === "manual") return false;
  return isPreprintSource(p, guardrails);
}

export function isBlocklisted(
  p: Paper,
  guardrails?: GuardrailsConfig,
): boolean {
  const ids = guardrails?.blocklist?.ids ?? [];
  if (ids.includes(p.id)) return true;

  const patterns = guardrails?.blocklist?.title_patterns ?? [];
  const title = p.title.toLowerCase();
  return patterns.some((pat) => title.includes(pat.toLowerCase()));
}

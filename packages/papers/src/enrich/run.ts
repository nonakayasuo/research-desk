import { loadConfig, loadGuardrails } from "../config.js";
import { enrichPaperFromOpenAlex } from "./openalex-lookup.js";
import { applyRecommendations } from "./priority.js";
import { validateAllPapers, writeValidateReport } from "../validate/run.js";
import type { Paper } from "../types.js";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function enrichAllPapers(papers: Paper[]): Promise<Paper[]> {
  const config = loadConfig();
  const guardrails = loadGuardrails();
  const mailto = config.contact_email;
  const enriched: Paper[] = [];

  console.log(`[enrich] updating metrics for ${papers.length} papers…`);

  for (let i = 0; i < papers.length; i++) {
    const p = papers[i];
    if (p.source === "manual" && !p.doi) {
      enriched.push({ ...p, priorityScore: null, recommended: true });
      continue;
    }

    try {
      const updated = await enrichPaperFromOpenAlex(p, mailto);
      enriched.push(updated);
    } catch (e) {
      console.warn(`[enrich] skip ${p.id}: ${(e as Error).message}`);
      enriched.push(p);
    }

    if ((i + 1) % 10 === 0) console.log(`[enrich] ${i + 1}/${papers.length}`);
    await sleep(120);
  }

  const withScores = applyRecommendations(enriched, config.recommendation, guardrails);
  const validated = validateAllPapers(withScores);
  const recCount = validated.papers.filter((p) => p.recommended).length;
  console.log(`[enrich] recommended: ${recCount} / ${validated.papers.length}`);
  if (validated.issues.length > 0) {
    console.log(`[enrich] validate issues: ${validated.issues.length}`);
  }
  writeValidateReport(validated);

  return validated.papers;
}

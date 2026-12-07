import fs from "node:fs";
import { loadConfig, loadGuardrails } from "../config.js";
import { applyRecommendations } from "../enrich/priority.js";
import { arxivYearMatches, parseArxivId } from "./arxiv-id.js";
import { isBlocklisted, isPreprint } from "./preprint.js";
import { titlesMatch } from "./title-similarity.js";
import { inconsistentYearHint } from "./year-consistency.js";
import type { GuardrailsConfig, Paper, QualityFlag } from "../types.js";
import { VALIDATE_REPORT_MD } from "../paths.js";

export type ValidateIssue = {
  paperId: string;
  title: string;
  flags: QualityFlag[];
  message: string;
};

export type ValidateResult = {
  issues: ValidateIssue[];
  papers: Paper[];
};

function detectIssues(p: Paper, guardrails: GuardrailsConfig): QualityFlag[] {
  const flags = new Set<QualityFlag>(p.qualityFlags);

  if (isBlocklisted(p, guardrails)) flags.add("blocklisted");
  if (isPreprint(p, guardrails)) flags.add("preprint");

  const cited = p.citedByCount ?? 0;
  const fwci = p.fwci ?? 0;
  if (cited > guardrails.metrics.max_cited_by || fwci > guardrails.metrics.max_fwci) {
    flags.add("metrics_capped");
  }

  if (inconsistentYearHint(p, guardrails.enrich.year_hint_tolerance) != null) {
    flags.add("year_inconsistent");
  }

  if (p.source === "arxiv") {
    const info = parseArxivId(p.id, p.url);
    if (info && p.year != null && Math.abs(info.year - p.year) > guardrails.enrich.arxiv_year_tolerance) {
      flags.add("enrich_mismatch");
    }
    const venue = (p.venue ?? "").toLowerCase();
    if (
      venue &&
      !venue.includes("arxiv") &&
      info &&
      p.year != null &&
      !arxivYearMatches(p.id, p.year, p.url, 0)
    ) {
      flags.add("enrich_mismatch");
    }
  }

  return [...flags];
}

export function validateAllPapers(papers: Paper[]): ValidateResult {
  const guardrails = loadGuardrails();
  const config = loadConfig();
  const issues: ValidateIssue[] = [];

  const withFlags = papers.map((p) => {
    const flags = detectIssues(p, guardrails);
    const badYear = inconsistentYearHint(p, guardrails.enrich.year_hint_tolerance);

    // 上流（OpenAlex）が別レコードと取り違えている。year / venue / 指標は
    // まとめて同じ壊れたレコード由来なので捨てる。優先度の汚染を防ぐのが目的。
    const updated: Paper = badYear == null
      ? { ...p, qualityFlags: flags }
      : {
          ...p,
          year: null,
          venue: null,
          citedByCount: null,
          fwci: null,
          journalCitedness: null,
          qualityFlags: flags.filter((f) => f !== "metrics_capped"),
        };

    for (const flag of flags) {
      if (flag === "preprint" && p.source === "arxiv") continue;
      if (flag === "blocklisted") {
        issues.push({
          paperId: p.id,
          title: p.title,
          flags: [flag],
          message: "blocklist に含まれています",
        });
      } else if (flag === "enrich_mismatch") {
        issues.push({
          paperId: p.id,
          title: p.title,
          flags: [flag],
          message: "arXiv ID の年とメタデータ year が不一致（enrich 誤マッチの可能性）",
        });
      } else if (flag === "year_inconsistent") {
        issues.push({
          paperId: p.id,
          title: p.title,
          flags: [flag],
          message: `タイトル/URL は ${badYear} 年を示すのに year=${p.year}。上流メタデータの取り違えとみなし year/venue/指標を破棄`,
        });
      } else if (flag === "metrics_capped") {
        issues.push({
          paperId: p.id,
          title: p.title,
          flags: [flag],
          message: `被引用 ${p.citedByCount ?? 0} / FWCI ${p.fwci ?? 0} が上限超過`,
        });
      }
    }

    return updated;
  });

  const rescored = applyRecommendations(withFlags, config.recommendation, guardrails);
  return { issues, papers: rescored };
}

export function writeValidateReport(result: ValidateResult): void {
  const lines = [
    "# Papers validate report",
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
    `Issues: ${result.issues.length}`,
    "",
  ];

  if (result.issues.length === 0) {
    lines.push("No issues detected.");
  } else {
    for (const issue of result.issues) {
      lines.push(`## ${issue.paperId}`);
      lines.push("");
      lines.push(`- **Title**: ${issue.title}`);
      lines.push(`- **Flags**: ${issue.flags.join(", ")}`);
      lines.push(`- **Message**: ${issue.message}`);
      lines.push("");
    }
  }

  fs.writeFileSync(VALIDATE_REPORT_MD, lines.join("\n"), "utf8");
}

export function checkEnrichMatch(
  paperTitle: string,
  matchedTitle: string | undefined,
  guardrails?: GuardrailsConfig,
): boolean {
  const g = guardrails ?? loadGuardrails();
  if (!matchedTitle) return false;
  return titlesMatch(paperTitle, matchedTitle, g.enrich.title_similarity_min);
}

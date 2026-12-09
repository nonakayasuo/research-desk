// 外に出してよい集計（PublicSummary）を CSV にする（docs/gui-design.md §2.6）。
// PublicSummary だけを読むので、本文・ID・ハンドル・個人ごとの値は入らない。
// R や Excel で扱いやすいよう、縦長の形（1 行 = 1 つの値）にする

import { toCsv, type CsvCell } from "@research-desk/shared";
import type { Platform } from "../types.js";
import type { PublicSummary } from "./summary.js";

export const SUMMARY_CSV_HEADER = ["dataset", "label", "platform", "section", "name", "value", "partial", "note"];

export function summaryCsv(s: PublicSummary): string {
  const rows: CsvCell[][] = [];
  const add = (platform: Platform | "", section: string, name: string, value: CsvCell, partial: boolean | null = null, note = "") =>
    rows.push([s.datasetId, s.label, platform, section, name, value, partial, note]);
  for (const [platform, p] of Object.entries(s.platforms) as [Platform, NonNullable<PublicSummary["platforms"][Platform]>][]) {
    add(platform, "total", "posts", p.posts);
    add(platform, "total", "engagements", p.engagements);
    for (const [name, value] of Object.entries(p.metrics)) {
      const n = s.metricNotes[name];
      add(platform, "metric", name, value, null, n ? `${n.label}。${n.caveat}` : "");
    }
    for (const d of p.daily) add(platform, "daily", d.date, d.count, d.partial);
    for (const t of p.topTerms) add(platform, "term", t.term, t.count);
    for (const t of p.topHashtags) add(platform, "hashtag", t.term, t.count);
    for (const t of p.topDomains) add(platform, "domain", t.term, t.count);
    const o = p.observation;
    for (const w of o.windows) add(platform, "observation", "window", `${w.since}/${w.until}`);
    for (const w of o.coverageGaps) add(platform, "observation", "coverage_gap", `${w.since}/${w.until}`);
    add(platform, "observation", "truncated_runs", o.truncatedRuns, null, o.truncationReasons.join(" "));
    add(platform, "observation", "expansions_truncated", o.expansionsTruncated);
    add(platform, "observation", "failed_expansions", o.failedExpansions);
    add(platform, "observation", "legacy", o.legacy);
  }
  for (const [name, value] of Object.entries(s.excluded ?? {})) {
    if (typeof value === "number" || typeof value === "boolean") add("", "excluded", name, value);
    else if (Array.isArray(value)) add("", "excluded", name, value.join(" "));
  }
  return toCsv(SUMMARY_CSV_HEADER, rows);
}

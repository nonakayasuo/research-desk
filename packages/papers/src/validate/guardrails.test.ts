import { describe, expect, test } from "bun:test";
import { parseArxivId, arxivYearMatches } from "./arxiv-id.js";
import { titleSimilarity, titlesMatch } from "./title-similarity.js";
import { isBlocklisted, isPreprint } from "./preprint.js";
import { computePriorityScore } from "../enrich/priority.js";
import { extractYearHints, inconsistentYearHint } from "./year-consistency.js";
import { dedupePapers, mergePapers } from "../store/merge.js";
import { classifyVenue } from "./venue-tier.js";
import type { Paper } from "../types.js";

const GUARDRAILS = {
  enrich: { title_similarity_min: 0.85, arxiv_year_tolerance: 1, year_hint_tolerance: 0, prefer_doi: true },
  metrics: { max_fwci: 50, max_cited_by: 500, max_priority_score: 200 },
  preprint: { sources: ["arxiv" as const], recency_weight: 1.0, relevance_weight: 1.0 },
  recommendation: { preprint_max_in_top_percent: 5, require_valid_enrich: false },
  blocklist: { ids: ["arxiv-2604.13047"], title_patterns: [] },
};

function makePaper(overrides: Partial<Paper>): Paper {
  return {
    id: "test-1",
    category: "css-misinformation",
    year: 2026,
    title: "Test Paper",
    authors: null,
    url: "http://arxiv.org/abs/2604.13047v1",
    doi: null,
    abstract: null,
    abstractJa: null,
    source: "arxiv",
    status: "new",
    readAt: null,
    collectedAt: null,
    memo: null,
    extra: [],
    venue: "arXiv",
    citedByCount: 0,
    fwci: null,
    journalCitedness: null,
    priorityScore: null,
    recommended: false,
    relevanceScore: 2,
    qualityFlags: [],
    countries: null,
    oaUrl: null,
    ...overrides,
  };
}

describe("arxiv-id", () => {
  test("parseArxivId from paper id", () => {
    const info = parseArxivId("arxiv-2604.13047", null);
    expect(info?.year).toBe(2026);
    expect(info?.month).toBe(4);
  });

  test("arxivYearMatches rejects 2020 vs 2026 arxiv", () => {
    expect(arxivYearMatches("arxiv-2604.13047", 2020, null, 1)).toBe(false);
    expect(arxivYearMatches("arxiv-2604.13047", 2026, null, 1)).toBe(true);
  });
});

describe("title-similarity", () => {
  test("identical titles match", () => {
    const t = "Integration of Deep Reinforcement Learning and Agent-based Simulation";
    expect(titlesMatch(t, t, 0.85)).toBe(true);
    expect(titleSimilarity(t, t)).toBe(1);
  });

  test("unrelated titles do not match", () => {
    expect(
      titlesMatch(
        "Integration of Deep Reinforcement Learning",
        "Climate Change Survey in IEEE",
        0.85,
      ),
    ).toBe(false);
  });
});

describe("preprint scoring", () => {
  test("arxiv preprint ignores inflated citations", () => {
    const p = makePaper({
      citedByCount: 1312,
      fwci: 912,
      year: 2026,
      relevanceScore: 2,
    });
    expect(isPreprint(p, GUARDRAILS)).toBe(true);
    const score = computePriorityScore(p, GUARDRAILS);
    expect(score).toBeLessThan(50);
    expect(score).toBeGreaterThan(0);
  });

  test("blocklisted paper detected", () => {
    const p = makePaper({ id: "arxiv-2604.13047" });
    expect(isBlocklisted(p, GUARDRAILS)).toBe(true);
  });

  test("published openalex paper uses capped metrics", () => {
    const p = makePaper({
      source: "openalex",
      citedByCount: 1000,
      fwci: 912,
      year: 2024,
      venue: "Nature",
    });
    const score = computePriorityScore(p, GUARDRAILS);
    expect(score <= 200).toBe(true);
  });
});

describe("year-consistency", () => {
  test("DOI や arXiv ID の連続数字を年として拾わない", () => {
    expect(
      extractYearHints("NASTRO dataset", "https://doi.org/10.5281/zenodo.20391935"),
    ).toEqual([]);
    expect(extractYearHints("Some Paper", "http://arxiv.org/abs/2604.13047v1")).toEqual([]);
  });

  test("タイトルの西暦と会議名の西暦を拾う", () => {
    const hints = extractYearHints(
      "... During The 2025 Us Palisades Fire",
      "https://aisel.aisnet.org/ecis2026/conf_theme/conf_theme/6",
    );
    expect(hints.sort()).toEqual([2025, 2026]);
  });

  test("2025年の事象を扱う論文の year が 2020 なら不整合", () => {
    const p = makePaper({
      source: "openalex",
      title: "Social Media And Disaster Communication ... During The 2025 Us Palisades Fire",
      url: "https://aisel.aisnet.org/ecis2026/conf_theme/conf_theme/6",
      year: 2020,
    });
    expect(inconsistentYearHint(p, 0)).toBe(2026);
  });

  test("過去の事象を扱う新しい論文は不整合にしない", () => {
    const p = makePaper({
      source: "openalex",
      title: "Revisiting the 2011 Tohoku earthquake coverage",
      url: "https://example.org/paper",
      year: 2026,
    });
    expect(inconsistentYearHint(p, 0)).toBeNull();
  });
});

describe("dedupePapers", () => {
  test("DOI が違っても同一タイトルなら1件に畳む（Zenodo バージョン違い）", () => {
    const a = makePaper({
      id: "doi-10-5281-zenodo-20391935",
      source: "openalex",
      title: "NASTRO - NArrative-linked STrategic Objectives dataset",
      doi: "10.5281/zenodo.20391935",
    });
    const b = makePaper({
      id: "doi-10-5281-zenodo-20391936",
      source: "openalex",
      title: "NASTRO - NArrative-linked STrategic Objectives dataset",
      doi: "10.5281/zenodo.20391936",
    });
    const out = dedupePapers([a, b]);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("doi-10-5281-zenodo-20391935");
  });

  test("タイトルが違えば畳まない", () => {
    const a = makePaper({ id: "x1", source: "openalex", title: "Talk2AI dataset", doi: "10.1/a" });
    const b = makePaper({ id: "x2", source: "openalex", title: "LLMs can persuade", doi: "10.1/b" });
    expect(dedupePapers([a, b])).toHaveLength(2);
  });
});

const VENUE_GUARDRAILS = {
  ...GUARDRAILS,
  venues: {
    notable: ["Digital Journalism", "Journal of the Association for Information Systems"],
  },
};

describe("classifyVenue", () => {
  test("arXiv は査読なし", () => {
    const v = classifyVenue(makePaper({ source: "arxiv", venue: "ArXiv.org" }));
    expect(v.tier).toBe("preprint");
  });

  test("Zenodo / Figshare / 大学リポジトリも査読なし扱い", () => {
    for (const venue of [
      "Zenodo (CERN European Organization for Nuclear Research)",
      "Figshare",
      "Research Square",
      "Lancaster EPrints (Lancaster University)",
      "TUGraz OPEN Library (Graz University of Technology)",
    ]) {
      const v = classifyVenue(makePaper({ source: "openalex", venue, qualityFlags: [] }));
      expect(v.tier).toBe("preprint");
    }
  });

  test("名簿にある誌は上位", () => {
    const v = classifyVenue(makePaper({
      source: "openalex", venue: "Digital Journalism",
      journalCitedness: 4.72, qualityFlags: [],
    }), VENUE_GUARDRAILS);
    expect(v.tier).toBe("notable");
  });

  test("被引用が低くても名簿にあれば上位（JAIS は 0.18 だが最上位8誌）", () => {
    const v = classifyVenue(makePaper({
      source: "openalex", venue: "Journal of the Association for Information Systems",
      journalCitedness: 0.18, qualityFlags: [],
    }), VENUE_GUARDRAILS);
    expect(v.tier).toBe("notable");
  });

  test("被引用が高くても名簿に無ければ上位と呼ばない（分野差があるため）", () => {
    const v = classifyVenue(makePaper({
      source: "openalex", venue: "Physics Reports",
      journalCitedness: 14.59, qualityFlags: [],
    }), VENUE_GUARDRAILS);
    expect(v.tier).toBe("peer_reviewed");
  });

  test("本会議の併設トラックは区別する", () => {
    const v = classifyVenue(makePaper({
      source: "manual", venue: "Companion Proceedings of the ACM Web Conference 2026",
      journalCitedness: null, qualityFlags: [],
    }), VENUE_GUARDRAILS);
    expect(v.label).toBe("査読あり・併設");
  });

  test("掲載先が無ければ不明として扱い、上位とは言わない", () => {
    const v = classifyVenue(makePaper({
      source: "openalex", venue: null, qualityFlags: [],
    }));
    expect(v.tier).toBe("peer_reviewed");
    expect(v.label).toBe("掲載先不明");
  });
});

describe("classifyVenue: 表示の細部", () => {
  test("上位の理由に掲載誌名を二重に書かない", () => {
    const v = classifyVenue(makePaper({
      source: "openalex", venue: "Digital Journalism",
      journalCitedness: 4.72, qualityFlags: [],
    }), VENUE_GUARDRAILS);
    expect(v.reason).toBe("分野の主要誌として名簿に登録");
  });
});

describe("mergePapers: manual の空欄で既存値を消さない", () => {
  test("papers.manual.json に venue が無くても、取得済みの掲載誌は残る", () => {
    const manual = makePaper({
      id: "m1", source: "manual", title: "Same Paper",
      doi: "10.1/x", venue: null, memo: "手元のメモ",
    });
    const existing = makePaper({
      id: "m1", source: "openalex", title: "Same Paper",
      doi: "10.1/x", venue: "Companion Proceedings of the ACM Web Conference 2026",
    });
    const [out] = mergePapers([manual], [existing], []);
    expect(out.venue).toBe("Companion Proceedings of the ACM Web Conference 2026");
    expect(out.memo).toBe("手元のメモ");
    expect(out.source).toBe("manual");
  });
});

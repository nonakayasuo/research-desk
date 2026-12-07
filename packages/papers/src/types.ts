export type PaperSource = "manual" | "openalex" | "arxiv";
export type PaperStatus = "reviewed" | "new" | "queued" | "rejected";

export type PaperExtra = { label: string; url: string };

export type QualityFlag =
  | "preprint"
  | "enrich_unmatched"
  | "enrich_mismatch"
  | "metrics_capped"
  | "year_inconsistent"
  | "blocklisted";

export type Paper = {
  id: string;
  category: string;
  year: number | null;
  title: string;
  authors: string | null;
  url: string;
  doi: string | null;
  abstract: string | null;
  /** 要旨の日本語訳（bun run papers:translate で埋める）。未訳は null */
  abstractJa: string | null;
  source: PaperSource;
  status: PaperStatus;
  /** 読了日（ISO 8601） */
  readAt: string | null;
  collectedAt: string | null;
  memo: string | null;
  extra: PaperExtra[];
  /** 掲載誌・会議名 */
  venue: string | null;
  /** 被引用数（OpenAlex） */
  citedByCount: number | null;
  /** 分野内引用影響力 FWCI（OpenAlex, 1.0=平均） */
  fwci: number | null;
  /** ジャーナル2年平均被引用（OpenAlex source, IF近似） */
  journalCitedness: number | null;
  /** 読む優先度スコア（自動計算） */
  priorityScore: number | null;
  /** おすすめ読了候補 */
  recommended: boolean;
  /** 収集時の関連性スコア */
  relevanceScore: number | null;
  /** 著者所属機関の国コード（ISO 3166-1 alpha-2, OpenAlex 由来）。取れない場合は null */
  countries: string[] | null;
  /** 品質フラグ（enrich 検証・blocklist 等） */
  qualityFlags: QualityFlag[];
};

export type GuardrailsConfig = {
  enrich: {
    title_similarity_min: number;
    arxiv_year_tolerance: number;
    /** タイトル・URL の示す年より year が古いときに許容する差 */
    year_hint_tolerance: number;
    prefer_doi: boolean;
  };
  metrics: {
    max_fwci: number;
    max_cited_by: number;
    max_priority_score: number;
  };
  preprint: {
    sources: PaperSource[];
    recency_weight: number;
    relevance_weight: number;
  };
  recommendation: {
    preprint_max_in_top_percent: number;
    require_valid_enrich: boolean;
  };
  blocklist: {
    ids: string[];
    title_patterns: string[];
  };
  venues?: {
    /** 「査読あり・上位」と表示する掲載先の名簿（部分一致・大小無視） */
    notable: string[];
  };
};

export type QueryConfig = {
  openalex: string[];
  arxiv: string[];
  category: string;
  /** このクエリ群だけ収集年を遡る（省略時は config の from_publication_date） */
  from_publication_date?: string;
};

export type CollectorConfig = {
  contact_email: string;
  from_publication_date: string;
  queries: Record<string, QueryConfig>;
  limits: {
    per_query: number;
    min_relevance_score: number;
    /** キーワード判定で落とした論文を何件まで標本として残すか（省略時 400） */
    rejected_sample_max?: number;
  };
  sources?: {
    openalex?: {
      /** 1クエリあたり取得数（省略時は limits.per_query） */
      per_query?: number;
      /** OpenAlex の work type。preprint を外せば査読を経たものに寄る */
      types?: string[];
      /** 掲載元の種別。repository を外すとリポジトリ収載を弾ける */
      source_types?: string[];
    };
    arxiv?: {
      /** 1クエリあたり取得数（省略時は limits.per_query） */
      per_query?: number;
      /** false で arXiv からの収集を止める */
      enabled?: boolean;
    };
  };
  translate?: {
    /** OpenRouter のモデル名（省略時は anthropic/claude-haiku-4.5） */
    model?: string;
  };
  recommendation?: {
    top_percent: number;
    min_cited_by: number;
    min_priority: number;
  };
};

export type PapersFile = {
  updatedAt: string;
  papers: Paper[];
};

export function defaultPaperFields(): Pick<
  Paper,
  | "venue"
  | "citedByCount"
  | "fwci"
  | "journalCitedness"
  | "priorityScore"
  | "recommended"
  | "abstractJa"
  | "relevanceScore"
  | "qualityFlags"
  | "countries"
> {
  return {
    venue: null,
    citedByCount: null,
    fwci: null,
    journalCitedness: null,
    priorityScore: null,
    recommended: false,
    abstractJa: null,
    relevanceScore: null,
    qualityFlags: [],
    countries: null,
  };
}

export function normalizePaper(p: Partial<Paper> & Pick<Paper, "id" | "category" | "title" | "url" | "source">): Paper {
  const defaults = defaultPaperFields();
  return {
    year: null,
    authors: null,
    doi: null,
    abstract: null,
    status: "new",
    readAt: null,
    collectedAt: null,
    memo: null,
    extra: [],
    ...defaults,
    ...p,
    recommended: p.recommended ?? defaults.recommended,
    relevanceScore: p.relevanceScore ?? defaults.relevanceScore,
    qualityFlags: p.qualityFlags ?? defaults.qualityFlags,
  };
}

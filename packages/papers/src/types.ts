export type PaperSource = "manual" | "openalex" | "arxiv" | "pubmed" | "crossref" | "semanticscholar";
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
  /** オープンアクセスで読める版の場所（OpenAlex の best_oa_location.pdf_url、無ければ open_access.oa_url）。無い・未確認は null */
  oaUrl: string | null;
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
  /** PubMed・Crossref・Semantic Scholar で探す語。書かなければ openalex の語で探す（入れた収集元だけ） */
  pubmed?: string[];
  crossref?: string[];
  semanticscholar?: string[];
  category: string;
  /** このクエリ群だけ収集年を遡る（省略時は config の from_publication_date） */
  from_publication_date?: string;
};

/** 分類ごとの表示名と関連度の判定（papers.yaml の categories） */
export type CategoryConfig = {
  /** 画面・文献一覧に出す名前（省略時は分類の ID） */
  label?: string;
  /** カード画像の英語版に出す名前（省略時は label） */
  label_en?: string;
  /** 関連度の判定。filter/relevance.ts の説明を参照 */
  relevance?: import("./filter/relevance.js").RelevanceRule;
};

export type CollectorConfig = {
  /** 研究テーマを 1〜2 文で（英語）。Jev との比較で問いの既定値に使う */
  topic?: string;
  /** 分類。書いた順に画面と文献一覧に並ぶ */
  categories?: Record<string, CategoryConfig>;
  /** Jev（関連度判定の検証）に送る問い。省略時は topic から作る */
  /** levels は 4 段階（関係なし・かすっている・関係あり・中心）。3 段目以上を関連ありとみなす */
  jev?: { relevant?: string; relevance?: string; levels?: string[] };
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
      /** 先頭のページが既に見た論文ばかりのとき、何ページ目まで進むか（省略時 3） */
      max_pages?: number;
    };
    arxiv?: {
      /** 1クエリあたり取得数（省略時は limits.per_query） */
      per_query?: number;
      /** false で arXiv からの収集を止める */
      enabled?: boolean;
      /** 検索する arXiv の分野（例: cs.SI）。省略時は全分野 */
      categories?: string[];
    };
    /** 医学・生命科学（NCBI）。enabled: true で入れる */
    pubmed?: { enabled?: boolean; per_query?: number };
    /** DOI のある論文全般（人文・社会科学に強い）。enabled: true で入れる */
    crossref?: { enabled?: boolean; per_query?: number; types?: string[] };
    /** 分野を問わない（計算機科学・医学に強い）。enabled: true で入れる。fields_of_study で分野を絞れる（例: Medicine） */
    semanticscholar?: { enabled?: boolean; per_query?: number; fields_of_study?: string[] };
  };
  translate?: {
    /** モデル名。`@cf/…` は Workers AI、それ以外は OpenRouter（省略時は @cf/openai/gpt-oss-120b） */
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
  | "oaUrl"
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
    oaUrl: null,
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

// 研究テーマの、よく直す項目を画面で読み書きする（docs/gui-design.md §2.3）。
// 対象：papers.yaml（テーマ・分類・検索語）、news.yaml（Google ニュース・検索語・媒体を絞る語）、sns.yaml（キーワード）、candidates.json（届ける数・👍 を数える人）。
// YAML は注釈を保つ yaml パッケージの Document で書き直し、画面に出していない項目には触らない。

import fs from "node:fs";
import path from "node:path";
import { configPath, EXAMPLES_CONFIG_DIR, writeFileAtomic } from "@research-desk/shared";
import { parseConfig as parseSnsConfig } from "@research-desk/sns/config";
import jsYaml from "js-yaml";
import YAML, { isMap, isSeq, type Document } from "yaml";

export type CategoryForm = {
  /** 新しく足した分類は空。保存のときに決める */
  id: string;
  label: string;
  labelEn: string;
  /** 細かい規則（relevance の terms・rules）を papers.yaml に書いた分類。画面では条件を直さない */
  advanced: boolean;
  /** 各グループから 1 語でも当たれば 1 点。空なら検索語に当たったものを全部通す */
  groups: string[][];
};
export type PaperQueryForm = { id: string; category: string; openalex: string[]; arxiv: string[] };
export type NewsQueryForm = { id: string; category: string; ja: string[]; en: string[] };
/** 論文の収集元（OpenAlex はいつも使う）。分野によって合う収集元が違う */
export const PAPER_SOURCES = ["arxiv", "pubmed", "crossref", "semanticscholar"] as const;
export type PaperSourceId = (typeof PAPER_SOURCES)[number];
export type ThemeForm = {
  papers: { topic: string; categories: CategoryForm[]; queries: PaperQueryForm[]; sources: Record<PaperSourceId, boolean> };
  news: { googleNews: boolean; queries: NewsQueryForm[]; outletKeywords: { ja: string[]; en: string[] } };
  sns: { keywords: string[] };
  candidates: { delivery: "app" | "discord"; maxPapers: number; maxNews: number; adoptUserIds: string[] };
};

export const THEME_FILES = ["papers.yaml", "news.yaml", "sns.yaml", "candidates.json"] as const;

type AnyMap = Record<string, unknown>;
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const obj = (v: unknown): AnyMap => (v && typeof v === "object" && !Array.isArray(v) ? (v as AnyMap) : {});

function readDoc(name: string): Document {
  const file = configPath(name);
  const doc = YAML.parseDocument(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
  if (doc.errors.length) throw new Error(`${name} を読めません: ${doc.errors[0].message}`);
  return doc;
}

function readCandidates(): AnyMap {
  const file = configPath("candidates.json");
  return fs.existsSync(file) ? obj(JSON.parse(fs.readFileSync(file, "utf8"))) : {};
}

export function loadTheme(): ThemeForm {
  const p = obj(readDoc("papers.yaml").toJS());
  const n = obj(readDoc("news.yaml").toJS());
  const s = obj(readDoc("sns.yaml").toJS());
  const c = readCandidates();
  return {
    papers: {
      topic: typeof p.topic === "string" ? p.topic : "",
      categories: Object.entries(obj(p.categories)).map(([id, v]) => {
        const r = obj(obj(v).relevance);
        return {
          id,
          label: String(obj(v).label ?? ""),
          labelEn: String(obj(v).label_en ?? ""),
          advanced: "rules" in r || "preset" in r,
          groups: Array.isArray(r.groups) ? r.groups.map(strs) : [],
        };
      }),
      queries: Object.entries(obj(p.queries)).map(([id, v]) => ({ id, category: String(obj(v).category ?? ""), openalex: strs(obj(v).openalex), arxiv: strs(obj(v).arxiv) })),
      // arXiv は書いていなければ使う（今まで通り）。ほかは入れたときだけ
      sources: Object.fromEntries(
        PAPER_SOURCES.map((k) => [k, k === "arxiv" ? obj(obj(p.sources)[k]).enabled !== false : obj(obj(p.sources)[k]).enabled === true]),
      ) as Record<PaperSourceId, boolean>,
    },
    news: {
      googleNews: obj(n.google_news).enabled !== false,
      queries: Object.entries(obj(n.queries)).map(([id, v]) => ({ id, category: String(obj(v).category ?? ""), ja: strs(obj(v).ja), en: strs(obj(v).en) })),
      outletKeywords: { ja: strs(obj(n.outlet_keywords).ja), en: strs(obj(n.outlet_keywords).en) },
    },
    sns: { keywords: strs(s.keywords) },
    candidates: {
      // 書いていなければ Discord（今までの使い方を変えない）
      delivery: c.delivery === "app" ? "app" : "discord",
      maxPapers: Number(c.max_papers ?? 10),
      maxNews: Number(c.max_news ?? 10),
      adoptUserIds: strs(c.adopt_user_ids),
    },
  };
}

const clean = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];

/** 画面から来た値を整える（空白・重複・空の行を外す） */
/**
 * テーマが空か、雛形・書き方の例（examples/config・examples/themes/*）の文のままか。初めての案内で「まだ書いていない」と出すのに使う。
 * 雛形が中立になる前に写した人（例のテーマのまま）も「まだ」とみなす
 */
export function isExampleTopic(topic: string): boolean {
  const t = topic.trim();
  if (!t) return true;
  const themesDir = path.join(EXAMPLES_CONFIG_DIR, "..", "themes");
  const files = [path.join(EXAMPLES_CONFIG_DIR, "papers.yaml")];
  try {
    for (const d of fs.readdirSync(themesDir)) files.push(path.join(themesDir, d, "papers.yaml"));
  } catch {
    // 例のテーマが無い
  }
  return files.some((f) => {
    try {
      return t === ((jsYaml.load(fs.readFileSync(f, "utf8")) as { topic?: string } | null)?.topic ?? "").trim();
    } catch {
      return false;
    }
  });
}

export function normalizeTheme(f: ThemeForm): ThemeForm {
  return {
    papers: {
      topic: f.papers.topic.trim(),
      categories: f.papers.categories.map((c) => ({ ...c, label: c.label.trim(), labelEn: c.labelEn.trim(), groups: c.groups.map(clean).filter((g) => g.length) })),
      queries: f.papers.queries.map((q) => ({ ...q, openalex: clean(q.openalex), arxiv: clean(q.arxiv) })),
      sources: Object.fromEntries(PAPER_SOURCES.map((k) => [k, !!f.papers.sources?.[k]])) as Record<PaperSourceId, boolean>,
    },
    news: {
      googleNews: !!f.news.googleNews,
      queries: f.news.queries.map((q) => ({ ...q, ja: clean(q.ja), en: clean(q.en) })),
      outletKeywords: { ja: clean(f.news.outletKeywords.ja), en: clean(f.news.outletKeywords.en) },
    },
    sns: { keywords: clean(f.sns.keywords) },
    candidates: { delivery: f.candidates.delivery === "app" ? "app" : "discord", maxPapers: Number(f.candidates.maxPapers), maxNews: Number(f.candidates.maxNews), adoptUserIds: clean(f.candidates.adoptUserIds) },
  };
}

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function uniqueId(base: string, taken: Set<string>, sep: string): string {
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}${sep}${i}`;
  taken.add(id);
  return id;
}

/** 新しく足した分類・検索語に名前を付ける（既にある名前は変えない。論文や記事がその名前を持っているため） */
export function assignIds(f: ThemeForm): ThemeForm {
  const cats = new Set(f.papers.categories.map((c) => c.id).filter(Boolean));
  const categories = f.papers.categories.map((c, i) => (c.id ? c : { ...c, id: uniqueId(slug(c.labelEn) || `category-${i + 1}`, cats, "-") }));
  // 検索語の分類は、足したばかりの分類を画面の並び（"#<番号>"）で指すことがある
  const resolve = (cat: string) => (cat.startsWith("#") ? (categories[Number(cat.slice(1))]?.id ?? "") : cat);
  const pq = new Set(f.papers.queries.map((q) => q.id).filter(Boolean));
  const nq = new Set(f.news.queries.map((q) => q.id).filter(Boolean));
  return {
    ...f,
    papers: {
      ...f.papers,
      categories,
      queries: f.papers.queries.map((q) => {
        const category = resolve(q.category);
        return { ...q, category, id: q.id || uniqueId(category.replace(/-/g, "_") || "query", pq, "_") };
      }),
    },
    news: {
      ...f.news,
      queries: f.news.queries.map((q) => {
        const category = resolve(q.category);
        return { ...q, category, id: q.id || uniqueId(category.replace(/-/g, "_") || "query", nq, "_") };
      }),
    },
  };
}

export function validateTheme(f: ThemeForm): string[] {
  const errs: string[] = [];
  if (!f.papers.topic) errs.push("研究テーマを書いてください");
  if (f.papers.categories.length === 0) errs.push("分類を 1 つ以上作ってください");
  const ids = new Set<string>();
  f.papers.categories.forEach((c, i) => {
    if (!c.label) errs.push(`分類 ${i + 1} の名前を書いてください`);
    if (c.id && ids.has(c.id)) errs.push(`分類の名前（${c.id}）が重なっています`);
    ids.add(c.id);
  });
  const catOk = (cat: string) => ids.has(cat);
  f.papers.queries.forEach((q, i) => {
    if (!catOk(q.category)) errs.push(`論文の検索語 ${i + 1} の分類を選んでください`);
    if (!q.openalex.length && !q.arxiv.length) errs.push(`論文の検索語 ${i + 1} に、OpenAlex か arXiv の検索語を 1 つ以上書いてください`);
  });
  if (f.papers.queries.length === 0) errs.push("論文の検索語を 1 つ以上作ってください");
  f.news.queries.forEach((q, i) => {
    if (!catOk(q.category)) errs.push(`ニュースの検索語 ${i + 1} の分類を選んでください`);
    if (!q.ja.length && !q.en.length) errs.push(`ニュースの検索語 ${i + 1} に、日本語か英語の検索語を 1 つ以上書いてください`);
  });
  for (const [label, n] of [
    ["1 回に届ける論文の数", f.candidates.maxPapers],
    ["1 回に届けるニュースの数", f.candidates.maxNews],
  ] as const) {
    if (!Number.isInteger(n) || n < 0 || n > 50) errs.push(`${label}は 0〜50 にしてください`);
  }
  if (f.candidates.adoptUserIds.some((x) => !/^\d{5,25}$/.test(x))) errs.push("👍 を数える人は、Discord のユーザー ID（数字）で書いてください");
  return errs;
}

/** 一覧を書く。前が [a, b] の形なら同じ形で書く */
function setList(doc: Document, path: (string | number)[], list: string[], flowDefault = false) {
  const before = doc.getIn(path, true);
  const node = doc.createNode(list);
  node.flow = isSeq(before) ? !!before.flow : flowDefault;
  doc.setIn(path, node);
}

/** 画面で消したものを外す */
function dropMissing(doc: Document, path: string[], keep: Set<string>) {
  const m = doc.getIn(path, true);
  if (!isMap(m)) return;
  for (const it of [...m.items]) {
    const k = String((it.key as { value?: unknown })?.value ?? it.key);
    if (!keep.has(k)) doc.deleteIn([...path, k]);
  }
}

/** 画面の並びにそろえる（分類は書いた順に画面と文献一覧に並ぶ） */
function reorder(doc: Document, path: string[], ids: string[]) {
  const m = doc.getIn(path, true);
  if (!isMap(m)) return;
  const key = (it: (typeof m.items)[number]) => String((it.key as { value?: unknown })?.value ?? it.key);
  m.items.sort((a, b) => ids.indexOf(key(a)) - ids.indexOf(key(b)));
}

function applyPapers(doc: Document, f: ThemeForm["papers"]) {
  doc.setIn(["topic"], f.topic);
  dropMissing(doc, ["categories"], new Set(f.categories.map((c) => c.id)));
  for (const c of f.categories) {
    doc.setIn(["categories", c.id, "label"], c.label);
    if (c.labelEn) doc.setIn(["categories", c.id, "label_en"], c.labelEn);
    else doc.deleteIn(["categories", c.id, "label_en"]);
    if (c.advanced) continue;
    if (c.groups.length) {
      const node = doc.createNode({ groups: c.groups });
      const groups = node.get("groups", true);
      if (isSeq(groups)) for (const g of groups.items) if (isSeq(g)) g.flow = true;
      doc.setIn(["categories", c.id, "relevance"], node);
    } else {
      doc.deleteIn(["categories", c.id, "relevance"]);
    }
  }
  reorder(doc, ["categories"], f.categories.map((c) => c.id));
  dropMissing(doc, ["queries"], new Set(f.queries.map((q) => q.id)));
  for (const q of f.queries) {
    for (const k of ["openalex", "arxiv"] as const) {
      if (q[k].length) setList(doc, ["queries", q.id, k], q[k]);
      else doc.deleteIn(["queries", q.id, k]);
    }
    doc.setIn(["queries", q.id, "category"], q.category);
  }
  reorder(doc, ["queries"], f.queries.map((q) => q.id));
  for (const k of PAPER_SOURCES) {
    const before = doc.getIn(["sources", k, "enabled"]);
    // 書いていない既定のまま（arXiv は使う、ほかは使わない）なら書き足さない
    if (before === undefined && f.sources[k] === (k === "arxiv")) continue;
    doc.setIn(["sources", k, "enabled"], f.sources[k]);
  }
}

function applyNews(doc: Document, f: ThemeForm["news"]) {
  doc.setIn(["google_news", "enabled"], f.googleNews);
  dropMissing(doc, ["queries"], new Set(f.queries.map((q) => q.id)));
  for (const q of f.queries) {
    doc.setIn(["queries", q.id, "category"], q.category);
    for (const k of ["ja", "en"] as const) {
      if (q[k].length) setList(doc, ["queries", q.id, k], q[k], true);
      else doc.deleteIn(["queries", q.id, k]);
    }
  }
  reorder(doc, ["queries"], f.queries.map((q) => q.id));
  setList(doc, ["outlet_keywords", "ja"], f.outletKeywords.ja, true);
  setList(doc, ["outlet_keywords", "en"], f.outletKeywords.en, true);
}

/** 書き出す本文を作る（書く前に、読み直せるかを確かめる） */
export function renderTheme(form: ThemeForm): Record<(typeof THEME_FILES)[number], string> {
  const f = form;
  const papers = readDoc("papers.yaml");
  applyPapers(papers, f.papers);
  const news = readDoc("news.yaml");
  applyNews(news, f.news);
  const sns = readDoc("sns.yaml");
  setList(sns, ["keywords"], f.sns.keywords);
  const c = readCandidates();
  c.delivery = f.candidates.delivery;
  c.max_papers = f.candidates.maxPapers;
  c.max_news = f.candidates.maxNews;
  c.adopt_user_ids = f.candidates.adoptUserIds;
  const out = {
    "papers.yaml": papers.toString({ lineWidth: 0 }),
    "news.yaml": news.toString({ lineWidth: 0 }),
    "sns.yaml": sns.toString({ lineWidth: 0 }),
    "candidates.json": `${JSON.stringify(c, null, 2)}\n`,
  };
  // ほかのパッケージと同じ読み方（js-yaml）で読めるか。SNS は設定の確かめも通す
  jsYaml.load(out["papers.yaml"]);
  jsYaml.load(out["news.yaml"]);
  parseSnsConfig(jsYaml.load(out["sns.yaml"]));
  return out;
}

export type SaveThemeResult = { ok: true; theme: ThemeForm } | { ok: false; errors: string[] };

export function saveTheme(input: ThemeForm): SaveThemeResult {
  const f = assignIds(normalizeTheme(input));
  const errors = validateTheme(f);
  if (errors.length) return { ok: false, errors };
  let out: ReturnType<typeof renderTheme>;
  try {
    out = renderTheme(f);
  } catch (e) {
    return { ok: false, errors: [(e as Error).message] };
  }
  for (const name of THEME_FILES) {
    const file = configPath(name);
    const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
    if (before !== out[name]) writeFileAtomic(file, out[name]);
  }
  return { ok: true, theme: loadTheme() };
}

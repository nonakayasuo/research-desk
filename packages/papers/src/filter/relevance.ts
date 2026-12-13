// 論文が研究テーマに関係するかの判定。カテゴリごとの規則は papers.yaml の categories.<id>.relevance に書く。
// 判定は設定だけで決まり、分野ごとの作り込みをコードに持たない（docs/library-design.md §2）。
//
// 1) 語の組（簡単な書き方。画面の「設定 → 研究テーマ」でも書ける）
//   relevance:
//     groups:                # 各グループから 1 語でも当たれば 1 点（題名と要旨を小文字で探す）
//       - [cancer, tumor, oncology]
//       - [immunotherapy, checkpoint inhibitor]
//     min_groups: 2          # 何グループ当たれば通すか（省略時はすべて）
//
// 2) 規則（細かく決めたいとき。papers.yaml に書く。例は examples/themes/）
//   relevance:
//     ignore: [political climate]         # 先に消す言い回し（語の区切りで当て、空白の数は問わない）
//     terms:                              # 語の一覧に名前を付ける
//       cancer: [cancer, tumor, oncology]
//       immuno: [immunotherapy, checkpoint inhibitor]
//     rules:                              # 上から順に見て、最初に当たった規則の点数にする
//       - { if: { all: [immuno, { has: cancer, in: title }] }, score: 3 }
//       - { if: { all: [immuno, { has: cancer, min_count: 2 }] }, score: 2, pass: always }
//       - { if: immuno, score: 1 }
//     otherwise: 0                        # どれにも当たらないときの点数（省略時 0）
//   条件は、語の一覧の名前（どれか 1 語が題名か要旨にある）か、次の形：
//     { has: <名前>, in: title }          … 題名にある
//     { has: <名前>, min_count: 2 }       … 題名と要旨に合わせて 2 回以上出る（語ごとの回数の合計）
//     { all: [条件, …] } / { any: [条件, …] } / { not: 条件 }
//   点数が papers.yaml の limits.min_relevance_score 以上なら通す。pass: always を付けた規則は点数によらず通し、
//   pass: never を付けた規則は落とす（点数は優先度の計算に残る）
//
// 規則が無いカテゴリは、検索語そのものを絞り込みとみなして全件を通す。

export type RelevanceResult = {
  score: number;
  passed: boolean;
};

export type Condition =
  | string
  | { has: string; in?: "title" | "text"; min_count?: number }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

export type ScoreRule = { if: Condition; score: number; pass?: "always" | "never" };

export type GroupsRule = { groups: string[][]; min_groups?: number };
export type RulesRule = {
  ignore?: string[];
  terms: Record<string, string[]>;
  rules: ScoreRule[];
  otherwise?: number;
};
export type RelevanceRule = GroupsRule | RulesRule;

export function scoreRelevance(
  category: string,
  title: string,
  abstract: string | null,
  minScore: number,
  rule?: RelevanceRule | null,
): RelevanceResult {
  if (rule && "preset" in (rule as object)) {
    throw new Error(
      `分類「${category}」の relevance.preset はなくなりました。判定は papers.yaml の relevance に terms と rules で書きます（書き方は examples/themes/climate-misinformation/papers.yaml）`,
    );
  }
  if (rule && "rules" in rule) return scoreRules(rule, title, abstract, minScore);
  if (rule && "groups" in rule) {
    const text = `${title} ${abstract ?? ""}`.toLowerCase();
    const hits = rule.groups.filter((g) => g.some((kw) => text.includes(kw.toLowerCase()))).length;
    const need = rule.min_groups ?? rule.groups.length;
    return { score: hits, passed: hits >= need };
  }
  return { score: minScore, passed: true };
}

/* ───────── 規則 ───────── */

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 消す言い回しを 1 つの正規表現に（英数字の端は語の区切りで当てる。空白の数は問わない） */
function ignorePattern(phrases: string[]): RegExp | null {
  const parts = phrases
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
    .map((p) => {
      const body = p.split(/\s+/).map(escapeRe).join("\\s+");
      return `${/^[a-z0-9]/.test(p) ? "\\b" : ""}${body}${/[a-z0-9]$/.test(p) ? "\\b" : ""}`;
    });
  return parts.length ? new RegExp(parts.join("|"), "g") : null;
}

function countOccurrences(text: string, keywords: string[]): number {
  let n = 0;
  for (const kw of keywords) {
    if (!kw) continue;
    let i = text.indexOf(kw);
    while (i !== -1) {
      n += 1;
      i = text.indexOf(kw, i + kw.length);
    }
  }
  return n;
}

type Compiled = { ignore: RegExp | null; terms: Map<string, string[]>; rules: ScoreRule[]; otherwise: number };
const compiledCache = new WeakMap<RulesRule, Compiled>();

/** 規則を確かめて使える形にする。書き間違い（無い名前・形の違う条件）は分かるように失敗する */
export function compileRules(rule: RulesRule): Compiled {
  const hit = compiledCache.get(rule);
  if (hit) return hit;
  const terms = new Map<string, string[]>();
  for (const [name, list] of Object.entries(rule.terms ?? {})) {
    if (!Array.isArray(list)) throw new Error(`relevance.terms.${name} は語の一覧（[a, b]）で書いてください`);
    terms.set(name, list.map((x) => String(x).toLowerCase()).filter(Boolean));
  }
  if (!Array.isArray(rule.rules) || !rule.rules.length) throw new Error("relevance.rules に規則を 1 つ以上書いてください");
  const check = (c: unknown, where: string): void => {
    if (typeof c === "string") {
      if (!terms.has(c)) throw new Error(`${where}：語の一覧「${c}」が relevance.terms にありません`);
      return;
    }
    if (!c || typeof c !== "object" || Array.isArray(c)) throw new Error(`${where}：条件の形が違います`);
    const o = c as Record<string, unknown>;
    if ("has" in o) {
      check(o.has, where);
      if (o.in !== undefined && o.in !== "title" && o.in !== "text") throw new Error(`${where}：in は title か text です`);
      if (o.min_count !== undefined && !(Number.isInteger(o.min_count) && (o.min_count as number) >= 1)) throw new Error(`${where}：min_count は 1 以上の整数です`);
    } else if ("all" in o || "any" in o) {
      const list = o.all ?? o.any;
      if (!Array.isArray(list) || !list.length) throw new Error(`${where}：all・any には条件の一覧を書いてください`);
      list.forEach((x, i) => check(x, `${where} の ${i + 1} つめ`));
    } else if ("not" in o) check(o.not, where);
    else throw new Error(`${where}：条件は語の一覧の名前か has・all・any・not で書いてください`);
  };
  rule.rules.forEach((r, i) => {
    if (typeof r?.score !== "number") throw new Error(`relevance.rules の ${i + 1} つめに score（点数）がありません`);
    if (r.pass !== undefined && r.pass !== "always" && r.pass !== "never") throw new Error(`relevance.rules の ${i + 1} つめ：pass は always か never です`);
    check(r.if, `relevance.rules の ${i + 1} つめ`);
  });
  const out = { ignore: ignorePattern(rule.ignore ?? []), terms, rules: rule.rules, otherwise: rule.otherwise ?? 0 };
  compiledCache.set(rule, out);
  return out;
}

function scoreRules(rule: RulesRule, title: string, abstract: string | null, minScore: number): RelevanceResult {
  const c = compileRules(rule);
  const strip = (s: string) => (c.ignore ? s.replace(c.ignore, " ") : s);
  const t = strip(title.toLowerCase());
  const text = strip(`${title} ${abstract ?? ""}`.toLowerCase());
  const test = (cond: Condition): boolean => {
    if (typeof cond === "string") return c.terms.get(cond)!.some((kw) => text.includes(kw));
    if ("has" in cond) {
      const kws = c.terms.get(cond.has)!;
      const where = cond.in === "title" ? t : text;
      if (cond.min_count && cond.min_count > 1) return countOccurrences(where, kws) >= cond.min_count;
      return kws.some((kw) => where.includes(kw));
    }
    if ("all" in cond) return cond.all.every(test);
    if ("any" in cond) return cond.any.some(test);
    return !test(cond.not);
  };
  for (const r of c.rules) {
    if (test(r.if)) return { score: r.score, passed: r.pass === "always" || (r.pass !== "never" && r.score >= minScore) };
  }
  return { score: c.otherwise, passed: c.otherwise >= minScore && c.otherwise > 0 };
}

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\u3040-\u309f\u30a0-\u30ff\u4e00-\u9faf]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/\s+/g, " ").trim();
}

export function doiKey(doi: string | null): string | null {
  if (!doi) return null;
  return doi.toLowerCase().replace(/^https?:\/\/doi\.org\//i, "").trim();
}

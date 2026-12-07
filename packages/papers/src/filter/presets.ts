// 関連度判定の「プリセット」。作者の研究テーマ（気候変動 × 偽情報・計算社会科学）に合わせた判定で、
// papers.yaml の categories.<id>.relevance.preset で名前を指定して使う。
// 自分のテーマで使うときは、プリセットではなく categories.<id>.relevance.groups に語群を書けばよい。

import type { RelevanceResult } from "./relevance.js";

const CLIMATE_GROUPS = [
  ["climate", "気候", "global warming", "greenhouse"],
  [
    "misinformation",
    "disinformation",
    "fake news",
    "false information",
    "misleading",
    "infodemic",
    "infoveillance",
    "conspiracy",
    "rumor",
    "rumour",
    "debunk",
    "prebunk",
    "fact-check",
    "fact check",
    "偽情報",
    "デマ",
    "陰謀論",
  ],
];

/** 誤情報研究が置かれる「情報環境」の文脈語。気候の言及が無くても分野の中核になりうる */
const INFO_ENV = [
  "social media",
  "online",
  "news",
  "platform",
  "twitter",
  "facebook",
  "reddit",
  "youtube",
  "internet",
  "digital media",
];

/**
 * 気候をめぐる情報の扱われ方を指す語。misinformation とは呼ばれないが同じ問題圏にある
 * （分極・エコーチェンバー・合意・否定論・遅延論・コミュニケーション）。
 */
const CLIMATE_DISCOURSE = [
  "polarization",
  "polarisation",
  "echo chamber",
  "consensus",
  "denial",
  "denialism",
  "skeptic",
  "sceptic",
  "delay",
  "communication",
  "discourse",
  "framing",
  "narrative",
  "public opinion",
  "media coverage",
  "分極",
  "世論",
  "報道",
];

/** 情報環境の構造そのものを指す語。誤情報とも気候とも名指さないが、本研究の対象である */
const STRUCTURE = ["echo chamber", "filter bubble", "polarization", "polarisation"];

const CSS_GROUPS = [
  [
    "computational social science",
    "agent-based",
    "agent based",
    "simulation",
    "network analysis",
    "social network",
    "computational model",
    "large language model",
    "llm",
    "simulate",
    "topic model",
    "text analysis",
    "content analysis",
  ],
  [
    "misinformation",
    "disinformation",
    "information",
    "social media",
    "climate",
    "fake news",
    "rumor",
    "rumour",
  ],
];

/**
 * 「事実が人を動かさない」側の文献（心理的麻痺・共感の減衰・ナラティブ）を拾うための語群。
 * 収集クエリが misinformation に寄っていたため、この系統は 1 件も入っていなかった。
 */
const AFFECT_TERMS = [
  "empathy",
  "compassion",
  "emotion",
  "affective",
  "moral",
  "narrative",
  "storytelling",
  "framing",
  "risk perception",
  "psychological distance",
  "construal level",
  "prosocial",
  "donation",
  "共感",
  "感情",
  "物語",
];

/** それ単体で分野が確定する語。気候への言及が無くても基礎文献として拾う */
const AFFECT_ANCHORS = [
  "psychic numbing",
  "compassion fade",
  "compassion collapse",
  "identifiable victim",
  "singularity effect",
  "affect heuristic",
  "finite pool of worry",
  "scope insensitivity",
  "scope neglect",
];

/**
 * 「political climate」「economic climate」等の慣用句。気候変動とは無関係なので
 * 判定前に落とす。これを残すと COVID の心理学論文が気候カテゴリに入る。
 */
const CLIMATE_IDIOMS =
  /\b(political|economic|social|business|cultural|current|organizational|organisational|workplace|investment|regulatory|academic|media)\s+climate\b/g;

function stripClimateIdioms(text: string): string {
  return text.replace(CLIMATE_IDIOMS, " ");
}

function countOccurrences(text: string, keywords: string[]): number {
  let n = 0;
  for (const kw of keywords) {
    let i = text.indexOf(kw);
    while (i !== -1) {
      n += 1;
      i = text.indexOf(kw, i + kw.length);
    }
  }
  return n;
}

function countGroupHits(text: string, groups: string[][]): number {
  let score = 0;
  for (const group of groups) {
    if (group.some((kw) => text.includes(kw))) score += 1;
  }
  return score;
}

function scoreClimatePreset(
  category: string,
  title: string,
  abstract: string | null,
  minScore: number,
): RelevanceResult {
  const text = `${title} ${abstract ?? ""}`.toLowerCase();

  let score = 0;
  if (category === "climate-misinformation") {
    const clean = stripClimateIdioms(text);
    const cleanTitle = stripClimateIdioms(title.toLowerCase());

    const hasMisinfo = CLIMATE_GROUPS[1].some((kw) => clean.includes(kw));
    const climateInTitle = CLIMATE_GROUPS[0].some((kw) => cleanTitle.includes(kw));
    // 要旨に1回出ただけ（リスク要因の羅列など）では気候の論文とみなさない
    const isClimate = climateInTitle || countOccurrences(clean, CLIMATE_GROUPS[0]) >= 2;

    // 気候 × 誤情報。本命
    if (hasMisinfo && isClimate) return { score: climateInTitle ? 3 : 2, passed: true };

    // 気候に触れていなくても、誤情報そのものを扱う研究は分野の中核。
    // 「気候 かつ 誤情報」に限ると、機序と対抗手段の文献がまるごと落ちる。
    if (hasMisinfo) return { score: 2, passed: 2 >= minScore };

    // 逆に、誤情報と名指さなくても、気候をめぐる言説の扱われ方を論じる研究も中核。
    // 分極・エコーチェンバー・合意・否定論・遅延論はいずれも同じ問題圏にある。
    if (isClimate && CLIMATE_DISCOURSE.some((kw) => clean.includes(kw))) {
      return { score: climateInTitle ? 3 : 2, passed: true };
    }

    // 気候にも誤情報にも触れないが、情報環境の構造そのものを論じる研究
    if (STRUCTURE.some((kw) => clean.includes(kw)) && INFO_ENV.some((kw) => clean.includes(kw))) {
      return { score: 2, passed: 2 >= minScore };
    }

    return { score: 0, passed: false };
  } else if (category === "climate-affect") {
    const clean = stripClimateIdioms(text);
    const cleanTitle = stripClimateIdioms(title.toLowerCase());

    // 分野が確定する語があれば、気候への言及が無くても基礎文献として拾う（Slovic 系は気候の論文ではない）
    if (AFFECT_ANCHORS.some((kw) => clean.includes(kw))) {
      return { score: 3, passed: 3 >= minScore };
    }

    const hasAffect = AFFECT_TERMS.some((kw) => clean.includes(kw));
    if (!hasAffect) return { score: 0, passed: false };

    // 感情語が 1 回出ただけでは、金融の「リスク認知」や素粒子物理の論文まで入ってしまう。
    // タイトルに出ているか、本文で 2 回以上言及されていることを求める。
    const affectInTitle = AFFECT_TERMS.some((kw) => cleanTitle.includes(kw));
    if (!affectInTitle && countOccurrences(clean, AFFECT_TERMS) < 2) return { score: 1, passed: false };

    // 感情語だけでは広すぎるので、気候の論文であることを climate-misinformation と同じ基準で求める
    const climateInTitle = CLIMATE_GROUPS[0].some((kw) => cleanTitle.includes(kw));
    const climateHits = countOccurrences(clean, CLIMATE_GROUPS[0]);
    if (!climateInTitle && climateHits < 2) return { score: 1, passed: false };

    score = climateInTitle ? 3 : 2;
  } else if (category === "css-misinformation") {
    score = countGroupHits(text, CSS_GROUPS);
    if (score < 2) return { score, passed: false };
  }

  return { score, passed: score >= minScore };
}


export const PRESETS: Record<string, (title: string, abstract: string | null, minScore: number) => RelevanceResult> = {
  "climate-misinformation": (t, a, m) => scoreClimatePreset("climate-misinformation", t, a, m),
  "climate-affect": (t, a, m) => scoreClimatePreset("climate-affect", t, a, m),
  "css-misinformation": (t, a, m) => scoreClimatePreset("css-misinformation", t, a, m),
};

import type { PaperView } from "@research-desk/papers/store/inbox";
import type { VenueTier } from "@research-desk/papers/validate/venue-tier";
import { CATEGORY_LABEL } from "../../paper-view";

export type CardLang = "ja" | "en";

export type CardContent = {
  lang: CardLang;
  eyebrow: string;
  category: string;
  tier: VenueTier;
  tierLabel: string;
  year: string | null;
  title: string;
  studiedLabel: string;
  studied: string;
  foundLabel: string;
  found: string;
  metrics: { label: string; value: string }[];
  footerLeft: string;
  footerRight: string;
};

const CATEGORY_EN: Record<string, string> = {
  citation: "Citation & methods",
  "ai-journalism": "Journalism & AI",
  "climate-media": "Climate & media",
  "climate-misinformation": "Climate misinformation",
  "css-misinformation": "CSS & information",
  misinformation: "Fake news & disasters",
  comparative: "Comparative & social media",
};

const TIER_EN: Record<VenueTier, string> = {
  preprint: "Not peer-reviewed",
  peer_reviewed: "Peer-reviewed",
  notable: "Top venue",
};

/** 1枚に収めるための切り詰め。語の途中で切れても末尾に … を付ける */
function clip(s: string, max: number): string {
  const t = s.trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

function authorsLine(authors: string | null, max: number): string {
  return authors ? clip(authors, max) : "";
}

/**
 * 要旨の和訳は「調べたこと → わかったこと」の順に書かれることが多いので、
 * 1文目を「調べたこと」、残りを「わかったこと」として分ける。
 */
function splitJa(brief: string): [string, string] {
  const sentences = brief.split("。").map((s) => s.trim()).filter(Boolean).map((s) => `${s}。`);
  return [sentences[0] ?? "", sentences.slice(1).join("")];
}

/**
 * 結果を述べる言い回しの強さ。「results」を含むだけの文（「結果を確認した」など）より、
 * 「we find」「revealed that」のように中身を言い切る文を優先する
 */
const FINDING_CUES: [RegExp, number][] = [
  [/\b(we find|we found|our (results|findings)|(results|findings|analys[ie]s) (show|reveal|suggest|indicate)|reveal(s|ed)? that|show(s|ed)? that|demonstrat(e|es|ed) that|indicat(e|es|ed) that|suggest(s|ed)? that)\b/i, 3],
  [/\b(reveal(s|ed)?|show(s|ed)?|find(s)?|found|demonstrat(e|es|ed)|indicat(e|es|ed|ing)|suggest(s|ed)?)\b/i, 2],
  [/\bresults?\b/i, 1],
];

function findingScore(s: string): number {
  return FINDING_CUES.find(([re]) => re.test(s))?.[1] ?? 0;
}

/** 英語の要約がまだ無いので、要旨から「目的の文」と「結果の文」を拾う */
function splitEnFromAbstract(abstract: string): [string, string] {
  const sentences = abstract
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 30);
  const studied =
    sentences.find((s) => /\b(this (study|paper|work|article|review|chapter)|we (examine|investigate|analy[sz]e|propose|present|develop|introduce|test|measure))\b/i.test(s)) ??
    sentences[0] ??
    "";
  // 最も強い言い回しの文を、先に出てくるものから選ぶ。どれにも当たらなければ最後の文
  let found = "";
  let best = 0;
  for (const s of sentences) {
    const score = s === studied ? 0 : findingScore(s);
    if (score > best) {
      best = score;
      found = s;
    }
  }
  if (!found) found = sentences[sentences.length - 1] ?? "";
  return [studied, found === studied ? "" : found];
}

export function cardContent(p: PaperView, lang: CardLang): CardContent {
  const year = p.year != null ? String(p.year) : null;
  const host = (() => {
    try {
      return new URL(p.url).host;
    } catch {
      return "";
    }
  })();

  if (lang === "ja") {
    const [studied, found] = p.abstractJa ? splitJa(p.abstractJa) : ["日本語の要旨はまだありません。", "英語版のカードを使うか、papers:translate で要旨を訳してください。"];
    return {
      lang,
      eyebrow: "論文サマリー",
      category: CATEGORY_LABEL[p.category] ?? p.category,
      tier: p.venueVerdict.tier,
      tierLabel: p.venueVerdict.label,
      year,
      title: clip(p.title, 120),
      studiedLabel: "調べたこと",
      studied: clip(studied, 95),
      foundLabel: "わかったこと",
      found: clip(found || "—", 120),
      metrics: [
        { label: "掲載", value: clip(p.venue || "記録なし", 30) },
        { label: "被引用", value: p.citedByCount != null ? String(p.citedByCount) : "—" },
        { label: "分野平均比", value: p.fwci ? `${p.fwci.toFixed(1)}×` : "—" },
        { label: "優先度", value: p.priorityScore != null ? String(p.priorityScore) : "—" },
      ],
      footerLeft: [authorsLine(p.authors, 70), host].filter(Boolean).join(" ・ "),
      footerRight: "research desk",
    };
  }

  const [studied, found] = splitEnFromAbstract(p.abstract ?? "");
  // 「査読あり・併設」は本会議ではなく併設トラック。英語でも区別を残す
  const companion = p.venueVerdict.label.includes("併設");
  return {
    lang,
    eyebrow: "PAPER AT A GLANCE",
    category: CATEGORY_EN[p.category] ?? p.category,
    tier: p.venueVerdict.tier,
    tierLabel: companion ? "Peer-reviewed (companion track)" : TIER_EN[p.venueVerdict.tier],
    year,
    title: clip(p.title, 130),
    studiedLabel: "What they studied",
    studied: clip(studied || "No abstract available.", 190),
    foundLabel: "What they found",
    found: clip(found || "—", 200),
    metrics: [
      { label: "Venue", value: clip(p.venue || "Not recorded", 30) },
      { label: "Citations", value: p.citedByCount != null ? String(p.citedByCount) : "—" },
      { label: "FWCI", value: p.fwci ? `${p.fwci.toFixed(1)}×` : "—" },
      { label: "Priority", value: p.priorityScore != null ? String(p.priorityScore) : "—" },
    ],
    footerLeft: [authorsLine(p.authors, 80), host].filter(Boolean).join(" · "),
    footerRight: "research desk",
  };
}

/** フォントを絞り込むために、カードに出る文字をすべて集める */
export function cardText(c: CardContent): string {
  return [
    c.eyebrow,
    c.category,
    c.tierLabel,
    c.year ?? "",
    c.title,
    c.studiedLabel,
    c.studied,
    c.foundLabel,
    c.found,
    ...c.metrics.flatMap((m) => [m.label, m.value]),
    c.footerLeft,
    c.footerRight,
    "…—×・·/0123456789",
  ].join("");
}

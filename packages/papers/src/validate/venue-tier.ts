import type { GuardrailsConfig, Paper } from "../types.js";

export type VenueTier = "preprint" | "peer_reviewed" | "notable";

export type VenueVerdict = {
  tier: VenueTier;
  /** UI に出す短いラベル */
  label: string;
  /** そう判定した根拠。ラベルだけでは信用の置きどころが分からないため必ず添える */
  reason: string;
  /** 用語を知らない人向けの説明。UI ではカーソルを乗せると出る */
  help: string;
};

const HELP = {
  preprint:
    "査読（分野の専門家による審査）を経ていません。arXiv のようなプレプリントサーバや、大学・機関のリポジトリ（保管庫）は、投稿すれば基本的にそのまま公開されます。引用はできますが、査読論文と同じ重みでは扱えません。",
  satellite:
    "本会議ではなく、併設のワークショップ等での発表です。本会議の採択とは基準が違うため、同じ重みで扱わないでください。",
  peer_reviewed:
    "査読を経て掲載された論文です。ただし掲載先は guardrails.yaml の主要誌名簿には入っていません。",
  notable:
    "guardrails.yaml の名簿に登録された、分野の主要な掲載先です。名簿は自分で編集できます。",
  unknown:
    "掲載先が記録されていません。査読の有無も判断できないので、原典で確認してください。",
} as const;

/**
 * プレプリントサーバ・汎用リポジトリ。ここに載っているだけでは査読を通っていない。
 * arXiv だけでなく Zenodo / Figshare / Research Square / 大学リポジトリも同じ扱い。
 */
const REPOSITORY =
  /arxiv|zenodo|figshare|research\s*square|eprints?|ssrn|preprints?\.org|\bosf\b|biorxiv|medrxiv|techrxiv|open\s+library|repository|hal\s+open/i;

/** 本会議ではない併設トラック。採択基準が本体と違うので区別する。 */
const SATELLITE = /companion|workshop|adjunct|late-?breaking|poster|doctoral\s+consortium/i;

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * 掲載先を判定する。
 *
 * 被引用系の数値（journalCitedness = OpenAlex の2年平均被引用）は分野をまたぐと
 * 格の指標にならない。実例: JAIS（情報システムの最上位8誌の一つ）は 0.18、
 * Physics Reports（物理のレビュー誌）は 14.59。閾値で並べると逆転する。
 * そのため **名簿（guardrails.yaml の venues.notable）を主、数値を従** とし、
 * 数値だけを根拠に「上位」とは呼ばない。
 */
export function classifyVenue(p: Paper, guardrails?: GuardrailsConfig): VenueVerdict {
  const venue = p.venue ?? "";
  const jc = p.journalCitedness;
  const cited = jc != null ? `2年平均被引用 ${jc.toFixed(1)}` : "掲載誌の指標なし";

  if (p.qualityFlags.includes("preprint") || p.source === "arxiv" || REPOSITORY.test(venue)) {
    return {
      tier: "preprint",
      label: "査読なし",
      reason: venue ? "誰でも投稿でき、審査を経ていません" : "掲載先の記録がありません",
      help: HELP.preprint,
    };
  }

  if (!venue) {
    return {
      tier: "peer_reviewed",
      label: "掲載先不明",
      reason: "掲載先が記録されていません",
      help: HELP.unknown,
    };
  }

  if (SATELLITE.test(venue)) {
    return {
      tier: "peer_reviewed",
      label: "査読あり・併設",
      reason: "併設ワークショップ等での発表",
      help: HELP.satellite,
    };
  }

  const notable = guardrails?.venues?.notable ?? [];
  const hit = notable.find((n) => norm(venue).includes(norm(n)));
  if (hit) {
    return {
      tier: "notable",
      label: "査読あり・上位",
      reason: "分野の主要誌として名簿に登録",
      help: HELP.notable,
    };
  }

  return { tier: "peer_reviewed", label: "査読あり", reason: cited, help: HELP.peer_reviewed };
}

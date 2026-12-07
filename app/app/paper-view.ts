/**
 * 論文アプリの表示用の定数と、タブの判定。
 * サーバ（page.tsx）とクライアントの両方から読むので "use client" を付けない。
 */
import type { PaperStatus } from "@research-desk/papers/types";
import type { PaperView } from "@research-desk/papers/store/inbox";
import type { VenueTier } from "@research-desk/papers/validate/venue-tier";

export type Tab = "new" | "check" | "queued" | "reviewed" | "rejected" | "all";

/** 未処理 → 採用／却下 → 読了 の流れの順。要確認は該当があるときだけ出す */
export const TABS: { key: Tab; label: string }[] = [
  { key: "new", label: "未処理" },
  { key: "check", label: "要確認" },
  { key: "queued", label: "採用" },
  { key: "reviewed", label: "読了" },
  { key: "rejected", label: "却下" },
  { key: "all", label: "すべて" },
];

export function parseTab(v: string | undefined): Tab {
  return TABS.some((t) => t.key === v) ? (v as Tab) : "new";
}

/** 上流メタデータの取り違え。通常の未処理から外して「要確認」に回す */
function isBroken(p: PaperView): boolean {
  return p.qualityFlags.includes("year_inconsistent");
}

export function inTab(tab: Tab, p: PaperView): boolean {
  switch (tab) {
    // blocklist 指定の論文は未処理に出さない。除外したものを読まされては意味がない
    case "new":
      return p.status === "new" && !p.blocked && !isBroken(p);
    case "check":
      return p.status === "new" && !p.blocked && isBroken(p);
    case "all":
      return true;
    default:
      return p.status === tab;
  }
}

export const BADGE = "inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[0.68rem] leading-tight font-bold";

export const STATUS_LABEL: Record<PaperStatus, { label: string; cls: string }> = {
  new: { label: "未処理", cls: "bg-[#fef3e2] text-[#9a5b00]" },
  queued: { label: "採用", cls: "bg-accent-soft text-accent" },
  reviewed: { label: "読了", cls: "bg-[#eef0f2] text-[#4a5568]" },
  rejected: { label: "却下", cls: "bg-[#f6e9e5] text-[#8c3b3b]" },
};

/** 査読の有無・掲載先の水準。border と組み合わせて使う */
export const TIER_CLS: Record<VenueTier, string> = {
  preprint: "border-[#e7cfc8] bg-[#f6e9e5] text-[#8c3b3b]",
  peer_reviewed: "border-border bg-bg text-ink2",
  notable: "border-accent bg-accent text-white",
};

export const CATEGORY_LABEL: Record<string, string> = {
  citation: "引用・手法",
  "ai-journalism": "ジャーナリズム・AI",
  "climate-media": "気候・メディア",
  "climate-misinformation": "気候×偽情報",
  "css-misinformation": "CSS×情報",
  misinformation: "フェイク・災害",
  comparative: "比較・SNS",
};

/** ISO 3166-1 alpha-2 → 日本語国名。OpenAlex から取れた分だけ持つ */
const COUNTRY: Record<string, string> = {
  AM: "アルメニア", AR: "アルゼンチン", AT: "オーストリア", AU: "オーストラリア",
  BE: "ベルギー", BR: "ブラジル", CA: "カナダ", CH: "スイス", CN: "中国",
  DE: "ドイツ", DK: "デンマーク", ES: "スペイン", FI: "フィンランド", FR: "フランス",
  GB: "英国", GR: "ギリシャ", HK: "香港", IE: "アイルランド", IL: "イスラエル",
  IN: "インド", IT: "イタリア", JP: "日本", KR: "韓国", MD: "モルドバ",
  MX: "メキシコ", NL: "オランダ", NO: "ノルウェー", NZ: "ニュージーランド",
  PL: "ポーランド", PT: "ポルトガル", RU: "ロシア", SE: "スウェーデン",
  SG: "シンガポール", TR: "トルコ", TW: "台湾", US: "米国", ZA: "南アフリカ",
};

/** 表に無い国は Intl の日本語名で補う */
const REGION = typeof Intl !== "undefined" && "DisplayNames" in Intl ? new Intl.DisplayNames(["ja"], { type: "region" }) : null;
const regionName = (c: string) => {
  try {
    return REGION?.of(c) ?? c;
  } catch {
    return c;
  }
};
export const countryNames = (codes: string[] | null) =>
  (codes || []).map((c) => COUNTRY[c] || regionName(c)).join("・");

/**
 * 品質フラグは内部の識別子なので、そのまま出さず日本語にする。
 * warn = 数値を信用してはいけないもの。それ以外は「測れていない」だけで質の評価ではない。
 */
export const FLAG_INFO: Record<string, { label: string; warn: boolean; why: string }> = {
  enrich_unmatched: {
    label: "外部指標なし", warn: false,
    why: "OpenAlex に対応するレコードが見つからず、被引用数・FWCI・掲載誌が取得できていません。新しいプレプリントでよく起きます。論文の質の評価ではありません。優先度が低く出るのは「測れていない」ためです。",
  },
  enrich_mismatch: {
    label: "照合ずれ", warn: true,
    why: "取得したレコードの年が arXiv ID の年と食い違います。掲載先や被引用数が別の論文のものである可能性があります。引用前に原典で確認してください。",
  },
  metrics_capped: {
    label: "指標が上限超過", warn: false,
    why: "被引用数または FWCI が guardrails.yaml の上限を超えたため、優先度の計算では頭打ちにしています。",
  },
  year_inconsistent: {
    label: "メタデータ破損", warn: true,
    why: "タイトル・URL が示す年と掲載年が矛盾します。上流の取り違えとみなし、年・掲載誌・被引用数を破棄しました。原典の DOI を引き直してください。",
  },
  blocklisted: {
    label: "除外指定", warn: true,
    why: "guardrails.yaml で除外対象に指定されています。",
  },
};

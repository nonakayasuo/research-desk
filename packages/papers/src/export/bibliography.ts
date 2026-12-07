import type { Paper } from "../types.js";

const CATEGORY_LABELS: Record<string, string> = {
  citation: "引用・手法",
  "ai-journalism": "ジャーナリズム・AI",
  "climate-media": "気候変動・メディア",
  "climate-misinformation": "気候×偽情報",
  "css-misinformation": "計算社会科学×情報",
  misinformation: "フェイクニュース・災害・情報",
  comparative: "社会調査・比較（SNS・言語）",
};

const CATEGORY_ORDER = [
  "citation",
  "ai-journalism",
  "climate-media",
  "climate-misinformation",
  "css-misinformation",
  "misinformation",
  "comparative",
];

function formatPaperSection(p: Paper): string {
  const lines: string[] = [];
  lines.push(`### ${p.title}`);
  lines.push("");

  // 著者 · 年 · 掲載 を 1 行に（イタリックの書誌行）
  const meta: string[] = [];
  if (p.authors) meta.push(p.authors);
  if (p.year) meta.push(String(p.year));
  if (p.venue) meta.push(p.venue);
  if (meta.length) {
    lines.push(`*${meta.join(" · ")}*`);
    lines.push("");
  }

  // 状態・おすすめ・指標を 1 行に
  const tags: string[] = [];
  if (p.status === "reviewed") {
    tags.push(p.readAt ? `✅ 読了済み（${p.readAt.slice(0, 10)}）` : "✅ 読了済み");
  } else if (p.status === "new") {
    tags.push("⬜ 未読");
  }
  if (p.recommended) tags.push(`⭐ おすすめ（優先度 ${p.priorityScore ?? "—"}）`);
  else if (p.priorityScore != null) tags.push(`優先度 ${p.priorityScore}`);
  if (p.citedByCount != null) tags.push(`被引用 ${p.citedByCount}`);
  if (p.fwci != null) tags.push(`FWCI ${p.fwci.toFixed(2)}`);
  if (p.journalCitedness != null) tags.push(`誌指標 ${p.journalCitedness.toFixed(2)}`);
  if (tags.length) {
    lines.push(tags.join("　·　"));
    lines.push("");
  }

  // リンク行（生 URL は出さず、ラベル付きリンクに）
  const links: string[] = [`[原文 ↗](${p.url})`];
  if (p.doi) links.push(`[DOI](https://doi.org/${p.doi})`);
  for (const e of p.extra) links.push(`[${e.label} ↗](${e.url})`);
  if (p.source !== "manual") {
    links.push(`ソース: ${p.source}${p.collectedAt ? `（${p.collectedAt.slice(0, 10)}）` : ""}`);
  }
  lines.push(links.join("　·　"));
  lines.push("");

  if (p.abstract) {
    const excerpt = p.abstract.length > 400 ? p.abstract.slice(0, 400) + "…" : p.abstract;
    lines.push(`> ${excerpt}`);
    lines.push("");
  }

  if (p.memo) {
    lines.push(`**メモ** — ${p.memo}`);
    lines.push("");
  }

  return lines.join("\n");
}

export function generateBibliography(papers: Paper[]): string {
  const grouped = new Map<string, Paper[]>();
  for (const p of papers) {
    const list = grouped.get(p.category) ?? [];
    list.push(p);
    grouped.set(p.category, list);
  }

  const lines: string[] = [
    "# 論文・文献メモ",
    "",
    "調査・執筆用の文献一覧。SSOT は [papers.json](./papers.json)。閲覧 UI は [index.html](./index.html)。",
    "",
    "> 本ファイルは `bun run papers:collect` 実行時に自動生成されます。手動文献の編集は [papers.manual.json](./papers.manual.json) を直接編集してください。",
    "",
    "**引用スタイルの参照**: [日本社会学会 投稿規定（原稿・引用）](https://jss-sociology.org/bulletin/guide/document/)",
    "",
    "---",
    "",
  ];

  const recommended = papers
    .filter((p) => p.recommended)
    .sort((a, b) => (b.priorityScore ?? 0) - (a.priorityScore ?? 0));

  if (recommended.length) {
    lines.push("## おすすめ（優先読了）");
    lines.push("");
    lines.push("被引用数・FWCI・ジャーナル指標・新しさから自動選定。詳細は [index.html](./index.html) の「おすすめ」タブ。");
    lines.push("");
    for (const p of recommended) lines.push(formatPaperSection(p));
    lines.push("---");
    lines.push("");
  }

  const categories = [
    ...CATEGORY_ORDER.filter((c) => grouped.has(c)),
    ...[...grouped.keys()].filter((c) => !CATEGORY_ORDER.includes(c)),
  ];

  for (const cat of categories) {
    const items = grouped.get(cat) ?? [];
    items.sort((a, b) => (b.priorityScore ?? 0) - (a.priorityScore ?? 0));
    const label = CATEGORY_LABELS[cat] ?? cat;
    lines.push(`## ${label}`);
    lines.push("");

    if (cat === "citation") {
      lines.push("| 資料 | リンク | メモ |");
      lines.push("| --- | --- | --- |");
      for (const p of items) {
        lines.push(`| ${p.title} | [開く ↗](${p.url}) | ${p.memo ?? ""} |`);
      }
      lines.push("");
      lines.push("---");
      lines.push("");
      continue;
    }

    for (const p of items) lines.push(formatPaperSection(p));
    lines.push("---");
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}

#!/usr/bin/env node
import fs from "node:fs";
import { Command } from "commander";
import { loadConfig } from "./config.js";
import { enrichAllPapers } from "./enrich/run.js";
import { runJevCompare } from "./jev/compare.js";
import { runJevScreen } from "./jev/screen.js";
import { runTranslate } from "./translate/run.js";
import { generateBibliography } from "./export/bibliography.js";
import { scoreRelevance } from "./filter/relevance.js";
import {
  BIBLIOGRAPHY_MD,
  PAPERS_JSON,
  PAPERS_MANUAL_JSON,
} from "./paths.js";
import { fetchArxiv } from "./sources/arxiv.js";
import { fetchOpenAlex } from "./sources/openalex.js";
import {
  countNew,
  loadPapersFile,
  mergePapers,
  paperKey,
  savePapersFile,
  dedupePapers,
} from "./store/merge.js";
import { isDismissed, loadDismissed } from "./store/dismissed.js";
import { loadRejected, mergeRejected, saveRejected, toRejected, DEFAULT_MAX, type RejectedPaper } from "./store/rejected.js";
import type { Paper } from "./types.js";
import { normalizePaper } from "./types.js";
import { setPaperStatus } from "./store/status.js";
import { validateAllPapers, writeValidateReport } from "./validate/run.js";
import { keyStatusLine } from "./sources/openalex-auth.js";
import { buildNetwork } from "./network/fetch.js";

async function runCollect(): Promise<void> {
  const config = loadConfig();
  const manualFile = loadPapersFile(PAPERS_MANUAL_JSON);
  const existingFile = loadPapersFile(PAPERS_JSON);
  const manual = manualFile.papers.map((p) => normalizePaper(p));
  const existing = (existingFile.papers.length ? existingFile.papers : manual).map((p) =>
    normalizePaper(p),
  );

  console.log(keyStatusLine());

  const incoming: Paper[] = [];
  const seenIncoming = new Set<string>();
  const failures: string[] = [];
  const rejectedNow: RejectedPaper[] = [];

  for (const [, q] of Object.entries(config.queries)) {
    for (const query of q.openalex) {
      console.log(`[collect] OpenAlex: ${query}`);
      let batch: Paper[] = [];
      try {
        batch = await fetchOpenAlex(query, q.category, {
          perPage: config.sources?.openalex?.per_query ?? config.limits.per_query,
          fromDate: q.from_publication_date ?? config.from_publication_date,
          mailto: config.contact_email,
          types: config.sources?.openalex?.types,
          sourceTypes: config.sources?.openalex?.source_types,
        });
      } catch (e) {
        // 1クエリの失敗で収集全体を落とさない。取れた分は保存する
        console.warn(`[collect] skip "${query}": ${(e as Error).message}`);
        failures.push(`OpenAlex: ${query}`);
      }
      for (const p of batch) {
        const rel = scoreRelevance(q.category, p.title, p.abstract, config.limits.min_relevance_score);
        if (!rel.passed) {
          // 判定の当否を後から検証できるよう、落としたものも標本として控える
          rejectedNow.push(toRejected(p, rel.score, query));
          continue;
        }
        const key = paperKey(p);
        if (seenIncoming.has(key)) continue;
        seenIncoming.add(key);
        incoming.push({ ...p, relevanceScore: rel.score });
      }
      await sleep(1200);   // OpenAlex は連続で叩くと 429 を返す
    }

    if (config.sources?.arxiv?.enabled === false) continue;

    for (const query of q.arxiv) {
      console.log(`[collect] arXiv: ${query}`);
      let batch: Paper[] = [];
      try {
        batch = await fetchArxiv(query, q.category, {
          maxResults: config.sources?.arxiv?.per_query ?? config.limits.per_query,
        });
      } catch (e) {
        console.warn(`[collect] skip "${query}": ${(e as Error).message}`);
        failures.push(`arXiv: ${query}`);
      }
      for (const p of batch) {
        const rel = scoreRelevance(q.category, p.title, p.abstract, config.limits.min_relevance_score);
        if (!rel.passed) {
          // 判定の当否を後から検証できるよう、落としたものも標本として控える
          rejectedNow.push(toRejected(p, rel.score, query));
          continue;
        }
        const key = paperKey(p);
        if (seenIncoming.has(key)) continue;
        seenIncoming.add(key);
        incoming.push({ ...p, relevanceScore: rel.score });
      }
      await sleep(3000);
    }
  }

  // 落とした論文の標本を残す。収集本体とは別ファイルで、papers.json には混ぜない
  const rejectedStore = loadRejected();
  const keptRejected = mergeRejected(rejectedStore.rejected, rejectedNow, config.limits.rejected_sample_max ?? DEFAULT_MAX);
  saveRejected(keptRejected);
  const total = rejectedNow.length + incoming.length;
  console.log(
    `[collect] キーワード判定: 通過 ${incoming.length} 件 / 却下 ${rejectedNow.length} 件` +
      (total ? `（却下率 ${Math.round((100 * rejectedNow.length) / total)}%）` : "") +
      ` · 標本 ${keptRejected.length} 件を保管`,
  );

  // 一度 Discord に回した・手元から外した論文は取り込み直さない（dismissed.json）
  const dismissed = loadDismissed();
  const fresh = incoming.filter((p) => !isDismissed(p, dismissed));
  if (fresh.length < incoming.length) {
    console.log(`[collect] 回答済みの候補を除外: ${incoming.length - fresh.length} 件（dismissed.json）`);
  }

  const newCount = countNew(existing, fresh);
  let merged = mergePapers(manual, existing, fresh).map((p) => normalizePaper(p));
  merged = await enrichAllPapers(merged);
  savePapersFile(PAPERS_JSON, merged);

  console.log(
    `[collect] done: ${fresh.length} fetched, ${newCount} new, ${merged.length} total in ${PAPERS_JSON}`,
  );
  if (failures.length) {
    console.warn(`[collect] 取得できなかったクエリ ${failures.length} 件:`);
    for (const f of failures) console.warn(`  - ${f}`);
  }
}

async function runValidate(): Promise<void> {
  const file = loadPapersFile(PAPERS_JSON);
  if (!file.papers.length) {
    console.error("[validate] papers.json is empty");
    process.exit(1);
  }
  const normalized = file.papers.map((p) => normalizePaper(p));
  // collect を通さずに混入した重複（Zenodo のバージョン違い DOI 等）もここで畳む
  const deduped = dedupePapers(normalized);
  const dropped = normalized.length - deduped.length;
  const result = validateAllPapers(deduped);
  savePapersFile(PAPERS_JSON, result.papers);
  writeValidateReport(result);
  console.log(
    `[validate] ${result.issues.length} issues, ${dropped} duplicates dropped, ${result.papers.length} papers saved`,
  );
}

async function runEnrich(): Promise<void> {
  const file = loadPapersFile(PAPERS_JSON);
  if (!file.papers.length) {
    console.error("[enrich] papers.json is empty — run collect first");
    process.exit(1);
  }
  const enriched = await enrichAllPapers(file.papers.map((p) => normalizePaper(p)));
  savePapersFile(PAPERS_JSON, enriched);
  console.log(`[enrich] saved ${enriched.length} papers`);
}

function runExport(): void {
  const file = loadPapersFile(PAPERS_JSON);
  if (!file.papers.length) {
    const manual = loadPapersFile(PAPERS_MANUAL_JSON);
    if (manual.papers.length) {
      savePapersFile(PAPERS_JSON, manual.papers.map((p) => normalizePaper(p)));
      file.papers = manual.papers;
    }
  }

  const md = generateBibliography(file.papers.map((p) => normalizePaper(p)));
  fs.writeFileSync(BIBLIOGRAPHY_MD, md, "utf8");
  console.log(`[export] wrote ${file.papers.length} papers to ${BIBLIOGRAPHY_MD}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

const program = new Command();
program.name("research-desk papers").description("論文の収集・検証・書き出し");

program.command("collect").action(async () => {
  await runCollect();
});

program
  .command("network")
  .description("採用・読了の論文の引用・共著・所属のつながりを OpenAlex から引き、network.json に書く")
  .option("--refresh", "取り置き（network-cache.json）を使わず全部引き直す")
  .action(async (o: { refresh?: boolean }) => {
    await buildNetwork({ refresh: o.refresh });
  });

program.command("enrich").action(async () => {
  await runEnrich();
});

program.command("validate").action(async () => {
  await runValidate();
});

program.command("export").action(() => {
  runExport();
});

program
  .command("mark-read <id>")
  .description("論文を読了済みにする")
  .action((id: string) => {
    const paper = setPaperStatus(id, "reviewed");
    console.log(`[mark-read] ${paper.title.slice(0, 60)}…`);
  });

program
  .command("mark-unread <id>")
  .description("論文を未読に戻す")
  .action((id: string) => {
    const paper = setPaperStatus(id, "new");
    console.log(`[mark-unread] ${paper.title.slice(0, 60)}…`);
  });

program
  .command("jev-compare")
  .description("収集時のキーワード判定と Jev（OpenRouter）の関連度判定を比べる")
  .option("--model <id>", "OpenRouter のモデル名（既定: typesafe/jev-1.13）")
  .option("--include-unlabeled", "未判断（new）の論文も Jev に掛けて、読む候補の並びを出す")
  .option("--limit <n>", "先頭 n 件だけ（試し打ち用）", (v) => Number.parseInt(v, 10))
  .option("--concurrency <n>", "同時に投げる数", (v) => Number.parseInt(v, 10), 4)
  .option("--dry-run", "API を呼ばず、件数と送信内容だけ表示する")
  .option("--fresh", "取り置いた Jev の返りを使わず、全件を問い合わせ直す")
  .action(async (opts: {
    model?: string;
    includeUnlabeled?: boolean;
    limit?: number;
    concurrency: number;
    dryRun?: boolean;
    fresh?: boolean;
  }) => {
    await runJevCompare(opts);
  });

program
  .command("jev-screen")
  .description("キーワード判定が落とした論文の標本に Jev を当て、取りこぼしを拾えるか測る")
  .option("--model <id>", "OpenRouter のモデル名（既定: typesafe/jev-1.13）")
  .option("--limit <n>", "先頭 n 件だけ（試し打ち・費用抑制用）", (v) => Number.parseInt(v, 10))
  .option("--concurrency <n>", "同時に投げる数", (v) => Number.parseInt(v, 10), 4)
  .option("--dry-run", "API を呼ばず、件数と送信内容だけ表示する")
  .option("--fresh", "取り置いた Jev の返りを使わず、全件を問い合わせ直す")
  .action(async (opts: { model?: string; limit?: number; concurrency: number; dryRun?: boolean; fresh?: boolean }) => {
    await runJevScreen(opts);
  });

program
  .command("translate")
  .description("要旨の日本語訳を付ける（OpenRouter 経由。翻訳済みは訳し直さない）")
  .option("--model <id>", "OpenRouter のモデル名（既定: config.yaml の translate.model）")
  .option("--limit <n>", "先頭 n 件だけ（試し打ち・費用抑制用）", (v) => Number.parseInt(v, 10))
  .option("--concurrency <n>", "同時に投げる数", (v) => Number.parseInt(v, 10), 4)
  .option("--dry-run", "API を呼ばず、件数と送信内容だけ表示する")
  .option("--fresh", "翻訳済みのものも訳し直す")
  .action(async (opts: { model?: string; limit?: number; concurrency: number; dryRun?: boolean; fresh?: boolean }) => {
    await runTranslate(opts);
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(err);
  process.exit(1);
});

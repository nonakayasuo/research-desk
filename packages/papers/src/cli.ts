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
import { fetchPubmed } from "./sources/pubmed.js";
import { fetchCrossref } from "./sources/crossref.js";
import { fetchSemanticScholar } from "./sources/semanticscholar.js";
import {
  countNew,
  loadPapersFile,
  mergePapers,
  paperKey,
  savePapersFile,
  savePapersKeepingEdits,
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
import { describeImport, importToLibrary } from "./import/library.js";
import { addSnowballPicks, snowball } from "./discover/snowball.js";
import { fetchFollowed } from "./discover/follow.js";
import { loadFollows, removeFollow } from "./store/follows.js";
import { createCollection, loadLibrary } from "./store/collections.js";

async function runCollect(): Promise<void> {
  const config = loadConfig();
  // 判定の書き間違いは、問い合わせる前に分かるように止める
  for (const [id, c] of Object.entries(config.categories ?? {})) {
    try {
      scoreRelevance(id, "", null, config.limits.min_relevance_score, c.relevance);
    } catch (e) {
      throw new Error(`papers.yaml の categories.${id}.relevance：${(e as Error).message}`);
    }
  }
  const manualFile = loadPapersFile(PAPERS_MANUAL_JSON);
  const existingFile = loadPapersFile(PAPERS_JSON);
  const snapshot = existingFile.papers.map((p) => normalizePaper(p));
  const manual = manualFile.papers.map((p) => normalizePaper(p));
  const existing = (existingFile.papers.length ? existingFile.papers : manual).map((p) =>
    normalizePaper(p),
  );

  console.log(keyStatusLine());
  // 一度 Discord に回した・手元から外した論文は取り込み直さない（dismissed.json）
  const dismissed = loadDismissed();
  const known = new Set(existing.map(paperKey));

  const incoming: Paper[] = [];
  const seenIncoming = new Set<string>();
  const failures: string[] = [];
  let attempts = 0;
  const rejectedNow: RejectedPaper[] = [];

  /** 取れた論文を判定にかけ、通ったものを候補に、落としたものを標本にする */
  const take = (batch: Paper[], category: string, query: string, opts: { keepAll?: boolean } = {}) => {
    for (const p of batch) {
      const rel = scoreRelevance(category, p.title, p.abstract, config.limits.min_relevance_score, config.categories?.[category]?.relevance);
      if (!rel.passed && !opts.keepAll) {
        // 判定の当否を後から検証できるよう、落としたものも標本として控える
        rejectedNow.push(toRejected(p, rel.score, query));
        continue;
      }
      const key = paperKey(p);
      if (seenIncoming.has(key)) continue;
      seenIncoming.add(key);
      incoming.push({ ...p, relevanceScore: rel.score });
    }
  };

  for (const [, q] of Object.entries(config.queries)) {
    for (const query of q.openalex) {
      attempts++;
      console.log(`[collect] OpenAlex: ${query}`);
      // 被引用数の多い順に取るので、先頭のページは毎週ほぼ同じになる。
      // 1 ページがまるごと既に見た論文（手元にある・dismissed）だったら、次のページへ進む
      const perPage = config.sources?.openalex?.per_query ?? config.limits.per_query;
      const maxPages = config.sources?.openalex?.max_pages ?? 3;
      let batch: Paper[] = [];
      for (let page = 1; page <= maxPages; page++) {
        let pageItems: Paper[] = [];
        try {
          pageItems = await fetchOpenAlex(query, q.category, {
            perPage,
            fromDate: q.from_publication_date ?? config.from_publication_date,
            mailto: config.contact_email,
            types: config.sources?.openalex?.types,
            sourceTypes: config.sources?.openalex?.source_types,
            page,
          });
        } catch (e) {
          // 1クエリの失敗で収集全体を落とさない。取れた分は保存する
          console.warn(`[collect] skip "${query}" (page ${page}): ${(e as Error).message}`);
          if (page === 1) failures.push(`OpenAlex: ${query}`);
          break;
        }
        batch = batch.concat(pageItems);
        const unseen = pageItems.filter((p) => !known.has(paperKey(p)) && !isDismissed(p, dismissed)).length;
        if (pageItems.length < perPage || unseen > 0) break;
        await sleep(1200);
      }
      take(batch, q.category, query);
      await sleep(1200);   // OpenAlex は連続で叩くと 429 を返す
    }

    if (config.sources?.arxiv?.enabled !== false) {
      for (const query of q.arxiv) {
        attempts++;
        console.log(`[collect] arXiv: ${query}`);
        let batch: Paper[] = [];
        try {
          batch = await fetchArxiv(query, q.category, {
            maxResults: config.sources?.arxiv?.per_query ?? config.limits.per_query,
            categories: config.sources?.arxiv?.categories,
          });
        } catch (e) {
          console.warn(`[collect] skip "${query}": ${(e as Error).message}`);
          failures.push(`arXiv: ${query}`);
        }
        take(batch, q.category, query);
        await sleep(3000);
      }
    }

    // 入れた収集元だけ（papers.yaml の sources.<名前>.enabled: true）。語を書いていなければ openalex の語で探す
    const fromDate = q.from_publication_date ?? config.from_publication_date;
    const extra: { name: string; enabled: boolean; terms: string[]; wait: number; run: (query: string) => Promise<Paper[]> }[] = [
      {
        name: "PubMed",
        enabled: !!config.sources?.pubmed?.enabled,
        terms: q.pubmed ?? q.openalex,
        wait: 1000,
        run: (query) => fetchPubmed(query, q.category, { maxResults: config.sources?.pubmed?.per_query ?? config.limits.per_query, fromDate, mailto: config.contact_email }),
      },
      {
        name: "Crossref",
        enabled: !!config.sources?.crossref?.enabled,
        terms: q.crossref ?? q.openalex,
        wait: 1000,
        run: (query) =>
          fetchCrossref(query, q.category, { maxResults: config.sources?.crossref?.per_query ?? config.limits.per_query, fromDate, mailto: config.contact_email, types: config.sources?.crossref?.types }),
      },
      {
        name: "Semantic Scholar",
        enabled: !!config.sources?.semanticscholar?.enabled,
        terms: q.semanticscholar ?? q.openalex,
        wait: process.env.SEMANTIC_SCHOLAR_API_KEY ? 1100 : 3000,
        run: (query) =>
          fetchSemanticScholar(query, q.category, {
            maxResults: config.sources?.semanticscholar?.per_query ?? config.limits.per_query,
            fromDate,
            fieldsOfStudy: config.sources?.semanticscholar?.fields_of_study,
          }),
      },
    ];
    for (const src of extra) {
      if (!src.enabled) continue;
      for (const query of src.terms) {
        attempts++;
        console.log(`[collect] ${src.name}: ${query}`);
        try {
          take(await src.run(query), q.category, query);
        } catch (e) {
          console.warn(`[collect] skip "${query}": ${(e as Error).message}`);
          failures.push(`${src.name}: ${query}`);
        }
        await sleep(src.wait);
      }
    }
  }

  // 追いかけている著者・掲載誌の新しい論文（papers/follows.json）。
  // 著者は自分で選んだ人なので判定で落とさない。掲載誌は幅が広いので、ほかの収集と同じ判定にかける
  const categoryIds = Object.keys(config.categories ?? {});
  for (const f of loadFollows()) {
    attempts++;
    const category = categoryIds.includes(f.category) ? f.category : (categoryIds[0] ?? f.category);
    console.log(`[collect] 追いかけ（${f.kind === "author" ? "著者" : "掲載誌"}）: ${f.name}`);
    try {
      take(await fetchFollowed({ ...f, category }, config.limits.per_query), category, `follow:${f.id}`, { keepAll: f.kind === "author" });
    } catch (e) {
      console.warn(`[collect] skip 追いかけ ${f.name}: ${(e as Error).message}`);
      failures.push(`追いかけ: ${f.name}`);
    }
    await sleep(1200);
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

  const fresh = incoming.filter((p) => !isDismissed(p, dismissed));
  if (fresh.length < incoming.length) {
    console.log(`[collect] 回答済みの候補を除外: ${incoming.length - fresh.length} 件（dismissed.json）`);
  }

  const newCount = countNew(existing, fresh);
  let merged = mergePapers(manual, existing, fresh).map((p) => normalizePaper(p));
  merged = await enrichAllPapers(merged);
  merged = savePapersKeepingEdits(PAPERS_JSON, merged, snapshot);

  console.log(
    `[collect] done: ${fresh.length} fetched, ${newCount} new, ${merged.length} total in ${PAPERS_JSON}`,
  );
  if (failures.length) {
    console.warn(`[collect] 取得できなかったクエリ ${failures.length} 件:`);
    for (const f of failures) console.warn(`  - ${f}`);
  }
  // 全部のクエリが失敗したときは「0 件だった」と区別できるよう失敗で終える（候補送信が再試行できるように）
  if (attempts > 0 && failures.length === attempts) {
    console.error("[collect] すべてのクエリで取得に失敗しました");
    process.exit(1);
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
  const snapshot = file.papers.map((p) => normalizePaper(p));
  const enriched = await enrichAllPapers(snapshot);
  savePapersKeepingEdits(PAPERS_JSON, enriched, snapshot);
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
  .command("import [inputs...]")
  .description("文献庫に入れる：RIS・BibTeX のファイル、DOI・arXiv ID（URL でもよい）を並べる")
  .option("-c, --category <id>", "入れる分類（papers.yaml の categories。省略すると最初の分類）")
  .option("--collection <名前>", "入れるコレクション（無ければ作る）")
  .action(async (inputs: string[], opts: { category?: string; collection?: string }) => {
    const config = loadConfig();
    const category = opts.category ?? Object.keys(config.categories ?? {})[0] ?? "main";
    if (config.categories && !(category in config.categories)) throw new Error(`分類 ${category} は papers.yaml の categories にありません`);
    const files = inputs.filter((x) => fs.existsSync(x)).map((x) => ({ name: x, text: fs.readFileSync(x, "utf8") }));
    const ids = inputs.filter((x) => !fs.existsSync(x)).join("\n");
    if (!files.length && !ids) throw new Error("取り込むファイルか DOI・arXiv ID を並べてください（例: bun run papers:import library.bib 10.1126/science.aap9559 2301.01234）");
    const name = opts.collection?.trim();
    const collection = name ? (loadLibrary().collections.find((c) => c.name.toLowerCase() === name.toLowerCase()) ?? createCollection(name)) : null;
    const skipTags = Object.values(config.categories ?? {}).flatMap((c) => [c.label, c.label_en]).filter((x): x is string => !!x);
    const r = await importToLibrary({ ids, files, category, mailto: config.contact_email ?? "", collection: collection?.id ?? null, skipTags });
    for (const p of r.result.added) console.log(`+ ${p.title}`);
    for (const p of r.result.moved) console.log(`→ ${p.title}`);
    console.log(r.message);
    if (!r.ok) process.exitCode = 1;
  });

program
  .command("snowball <id>")
  .description("起点の論文（papers.json の ID）から、参考文献（既定）か被引用をたどって候補を並べる。--add で選んだものを文献庫に入れる")
  .option("--citations", "被引用（起点を引用している論文）をたどる")
  .option("--refresh", "取り置き（7 日）を使わずに問い合わせ直す")
  .option("--add <ids...>", "並んだ候補の ID を文献庫に入れる（all で手元に無いテーマに合うもの全部）")
  .action(async (id: string, opts: { citations?: boolean; refresh?: boolean; add?: string[] }) => {
    const direction = opts.citations ? "citations" : "references";
    const r = await snowball(id, direction, { refresh: opts.refresh });
    if (r.notFound) throw new Error("起点の論文が OpenAlex で見つかりませんでした（DOI があると見つかりやすい）");
    if (opts.add?.length) {
      const ids = opts.add[0] === "all" ? r.candidates.filter((c) => !c.have && c.fits).map((c) => c.paper.id) : opts.add;
      const res = addSnowballPicks(id, direction, ids);
      for (const p of res.added) console.log(`+ ${p.title}`);
      for (const p of res.moved) console.log(`→ ${p.title}`);
      console.log(describeImport(res));
      return;
    }
    console.log(`${direction === "references" ? "参考文献" : "被引用"} ${r.total} 本（ここに ${r.candidates.length} 本）。◎ テーマに合いそう・✓ 手元にある`);
    for (const c of r.candidates) console.log(`${c.have ? "✓" : c.fits ? "◎" : " "} ${c.paper.id}  ${c.paper.year ?? "----"}  被引用 ${c.paper.citedByCount ?? "-"}  ${c.paper.title.slice(0, 90)}`);
  });

program
  .command("follow")
  .description("追いかけている著者・掲載誌を並べる（追いかけ始めるのは画面の論文の詳細から）。--remove で外す")
  .option("--remove <id>", "外す（OpenAlex の ID。A… か S…）")
  .action((opts: { remove?: string }) => {
    if (opts.remove) {
      removeFollow(opts.remove.toUpperCase());
      console.log(`${opts.remove} を外しました`);
      return;
    }
    const fs = loadFollows();
    if (!fs.length) console.log("まだ何も追いかけていません。画面の論文の詳細の「追いかける」から始められます");
    for (const f of fs) console.log(`${f.kind === "author" ? "著者  " : "掲載誌"} ${f.id}  ${f.name}（${f.category}、${f.since} から）`);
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
  .description("要旨の日本語訳を付ける（既定は Workers AI。翻訳済みは訳し直さない）")
  .option("--model <id>", "モデル名。@cf/… は Workers AI、それ以外は OpenRouter（既定: config.yaml の translate.model）")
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

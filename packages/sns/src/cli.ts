import { execFileSync } from "node:child_process";
import { Command } from "commander";
import { dataDir, dataPath, loadEnv } from "@research-desk/shared";
import { loadArticlesFile } from "@research-desk/news/store";
import { blueskyAccountAdapter } from "./adapters/bluesky.js";
import { createAdapters, NOT_PORTED_YET } from "./adapters/index.js";
import { analyzeAndSave } from "./analysis/store.js";
import { registerClassify } from "./classify/commands.js";
import { collect, runFailed } from "./collect.js";
import { loadConfig, type SnsConfig } from "./config.js";
import { expire } from "./lifecycle/expire.js";
import { forget } from "./lifecycle/forget.js";
import { maintain } from "./lifecycle/maintain.js";
import { verify } from "./lifecycle/verify.js";
import { isTerminal, loadTrack } from "./track/queue.js";
import { articleFailed, runTrack } from "./track/run.js";
import { accountPlan, articlePlan, keywordPlan, PlanError, type CollectPlan } from "./plan.js";
import { datasetVersion, isQuarantined, listDatasetIds, loadDataset, readJson } from "./store/dataset.js";
import { migrate } from "./store/migrate.js";
import { codingRoot, datasetsRoot, snsRoot, stateFile, tombstonesFile } from "./store/paths.js";
import { PLATFORMS, PLATFORM_LABEL, type Platform, type Run } from "./types.js";
import type { Adapter } from "./adapters/types.js";
import path from "node:path";

loadEnv();

let cfgCache: SnsConfig | null = null;
const cfg = () => (cfgCache ??= loadConfig());
// 1 回の実行でアダプタを使い回す（X の要求の上限 max_requests_per_run を、追跡と保守で合わせて数える）
let adaptersCache: Adapter[] | null = null;
const adapters = () => (adaptersCache ??= createAdapters(cfg()));

function parsePlatforms(value: string | undefined): Platform[] {
  if (!value) return PLATFORMS;
  const list = value.split(",").map((s) => s.trim()) as Platform[];
  const bad = list.filter((p) => !PLATFORMS.includes(p));
  if (bad.length) throw new Error(`知らないサービス: ${bad.join(", ")}（bluesky / x / youtube）`);
  return list;
}

function printRun(id: string, run: Run): void {
  for (const [p, r] of Object.entries(run.platforms)) {
    const gap = r!.coverageGap.length ? `  取れなかった期間 ${r!.coverageGap.map((g) => `${g.since.slice(0, 10)}〜${g.until.slice(0, 10)}`).join(", ")}` : "";
    const cut = r!.truncated ? `  打ち切り: ${r!.truncated}` : "";
    console.log(`[${id}] ${p}: ${r!.status}${r!.reason ? `（${r!.reason}）` : ""}${cut}${gap}`);
  }
}

async function runPlan(plan: CollectPlan, platforms: Platform[], expand: boolean, adapters: Adapter[] = createAdapters(cfg())): Promise<boolean> {
  const c = cfg();
  const { dataset, run } = await collect(plan, c, { platforms, expandTop: expand ? c.defaults.expand_top : 0, expandLimit: c.defaults.expand_limit }, adapters);
  printRun(dataset.meta.id, run);
  console.log(`[${dataset.meta.id}] 保存: 投稿 ${dataset.posts.length} 件・反応 ${dataset.engagements.length} 件（版 ${dataset.meta.dataRevision}）`);
  // 分析は収集と別の処理。失敗しても収集の結果は残す
  try {
    await runAnalyze(dataset.meta.id);
  } catch (e) {
    console.warn(`[${dataset.meta.id}] 分析に失敗（収集は保存済み。bun run sns:analyze で作り直せる）: ${(e as Error).message}`);
  }
  return !runFailed(run);
}

async function runAnalyze(id: string): Promise<void> {
  const { analysis } = await analyzeAndSave(id);
  for (const [p, a] of Object.entries(analysis.platforms)) {
    const m = a!.metrics;
    const o = a!.observation;
    const limits = [o.truncatedRuns ? `打ち切り ${o.truncatedRuns} 回` : "", o.coverageGaps.length ? `取れなかった期間 ${o.coverageGaps.length}` : "", o.legacy ? "v1 の記録" : ""].filter(Boolean).join("・");
    console.log(
      `[analyze] ${id} ${p}: 投稿 ${a!.posts}・反応 ${a!.engagements}・アカウント ${m["network.nodes"]}・モジュラリティ ${m["network.modularity"] ?? "—"}・構造的バイラリティ ${m["diffusion.largestCascade.structuralVirality"] ?? "—"}${limits ? `（${limits}）` : ""}`,
    );
  }
  const x = analysis.excluded;
  if (x.quarantinedPosts || x.quarantinedEngagements) console.log(`[analyze] ${id}: 隔離中で使わなかった 投稿 ${x.quarantinedPosts}・反応 ${x.quarantinedEngagements}`);
  if (x.platformsOnHold.length) console.log(`[analyze] ${id}: 分析を保留したサービス ${x.platformsOnHold.join(", ")}`);
}

const program = new Command();
program.name("sns").description("SNS（Bluesky・X）の投稿を集め、削除と保持の期限を守って保存する");

program
  .command("check")
  .description("各サービスの認証情報・データの置き場所を確かめる")
  .action(() => {
    for (const a of createAdapters(cfg())) {
      const s = a.available();
      console.log(`${PLATFORM_LABEL[a.platform].padEnd(8)} ${s.ok ? `OK${s.note ? `（${s.note}）` : ""}` : `使えません — ${s.reason}`}`);
    }
    for (const p of NOT_PORTED_YET) console.log(`${PLATFORM_LABEL[p].padEnd(8)} この版ではまだ使えません（既定で無効）`);
    const ids = listDatasetIds();
    const v1 = ids.filter((id) => datasetVersion(id) === 1).length;
    console.log(`データセット ${ids.length} 件${v1 ? `（うち古い形式 v1 が ${v1} 件。sns:migrate で移す）` : ""}`);
    // 別のリポジトリにデータを置いているとき、第三者の投稿を git に入れないよう確かめる
    const root = dataDir();
    try {
      execFileSync("git", ["-C", root, "rev-parse", "--show-toplevel"], { stdio: "ignore" });
      // 投稿だけでなく、分類の作業データ・墓標（投稿 ID）・保守の記録も入れない。sns/ の下をまるごと確かめる
      const must = [path.join(datasetsRoot(), "x"), path.join(codingRoot(), "x"), tombstonesFile(), stateFile(), path.join(snsRoot(), "x")];
      const open = must.filter((f) => {
        try {
          execFileSync("git", ["-C", root, "check-ignore", "-q", path.relative(root, f)], { stdio: "ignore" });
          return false;
        } catch {
          return true;
        }
      });
      if (open.length === 0) console.log("git      sns/ は .gitignore 済み");
      else {
        console.warn(
          `git      注意: ${root} は git の管理下で、sns/ の下の ${open.map((f) => path.relative(snsRoot(), f).replace(/(^|\/)x$/, "$1*")).join("・")} が .gitignore に入っていません。第三者の投稿や投稿 ID を含むので sns/ をまるごと足してください`,
        );
        process.exitCode = 1;
      }
    } catch {
      // git の管理外
    }
  });

program
  .command("keyword [query...]")
  .description("キーワードで投稿を集める（省略時は sns.yaml の keywords をすべて回す）")
  .option("-p, --platforms <list>", "使うサービス（bluesky,x,youtube）")
  .option("-l, --lang <lang>", "言語")
  .option("-d, --days <n>", "遡る日数")
  .option("--limit <n>", "1 サービスあたりの投稿の上限")
  .option("--no-expand", "リポスト・引用・返信を広げない")
  .action(async (words: string[], opts: { platforms?: string; lang?: string; days?: string; limit?: string; expand: boolean }) => {
    const c = cfg();
    const queries = words.length ? [words.join(" ")] : c.keywords;
    if (!queries.length) throw new Error("検索語がありません（引数か sns.yaml の keywords）");
    let ok = 0;
    for (const query of queries) {
      const plan = keywordPlan(query, c, {
        lang: opts.lang,
        days: opts.days ? Number(opts.days) : undefined,
        limit: opts.limit ? Number(opts.limit) : undefined,
      });
      if (await runPlan(plan, parsePlatforms(opts.platforms), opts.expand)) ok++;
    }
    if (ok === 0) process.exitCode = 1;
  });

program
  .command("article <articleId>")
  .description("ニュース記事（news/articles.json）の SNS での広がりを集める")
  .option("-p, --platforms <list>", "使うサービス")
  .action(async (articleId: string, opts: { platforms?: string }) => {
    const article = loadArticlesFile(dataPath("news", "articles.json")).articles.find((a) => a.id === articleId);
    if (!article) throw new Error(`記事が見つかりません: ${articleId}`);
    let plan: CollectPlan;
    try {
      plan = articlePlan(article, cfg());
    } catch (e) {
      if (e instanceof PlanError) throw new Error(`検索の条件を作れません（やり直しても同じ）: ${e.message}`);
      throw e;
    }
    if (!(await runPlan(plan, parsePlatforms(opts.platforms), true))) process.exitCode = 1;
  });

program
  .command("account <handle>")
  .description("Bluesky のアカウントの最近の投稿を起点に、リポスト・引用・返信の広がりを集める（ログイン不要）")
  .option("-d, --days <n>", "遡る日数")
  .option("--limit <n>", "起点にする投稿の上限", "100")
  .action(async (handle: string, opts: { days?: string; limit: string }) => {
    const h = handle.replace(/^@/, "");
    const c = cfg();
    const plan = accountPlan(h, c, { days: opts.days ? Number(opts.days) : undefined, limit: Number(opts.limit) });
    if (!(await runPlan(plan, ["bluesky"], true, [blueskyAccountAdapter(c.platforms.bluesky, h)]))) process.exitCode = 1;
  });

program
  .command("analyze [datasetId]")
  .description("データセットを分析し、内部用の analysis.json と外に出せる public-summary.json を作る（--all ですべて）")
  .option("--all", "すべてのデータセット（v1 は飛ばす）")
  .action(async (id: string | undefined, opts: { all?: boolean }) => {
    const ids = opts.all ? listDatasetIds().filter((i) => datasetVersion(i) === 2) : id ? [id] : [];
    if (!ids.length) throw new Error("datasetId か --all を指定してください");
    for (const i of ids) await runAnalyze(i);
  });

program
  .command("datasets")
  .description("保存しているデータセットを一覧する")
  .action(() => {
    for (const id of listDatasetIds()) {
      if (datasetVersion(id) === 1) {
        const m = readJson<{ collectedAt?: string; label?: string }>(path.join(datasetsRoot(), id, "meta.json"));
        console.log(`${(m?.collectedAt ?? "").slice(0, 16)}  ${id}  （v1: sns:migrate で移す）  ${(m?.label ?? "").slice(0, 40)}`);
        continue;
      }
      const ds = loadDataset(id)!;
      const counts = Object.entries(ds.meta.counts)
        .map(([p, c]) => `${p}:${c?.posts ?? 0}/${c?.engagements ?? 0}`)
        .join(" ");
      const q = ds.posts.filter(isQuarantined).length;
      console.log(`${ds.meta.updatedAt.slice(0, 16)}  ${id}  ${counts || "(0件)"}${q ? `  隔離 ${q}` : ""}  版 ${ds.meta.dataRevision}  ${ds.meta.label.slice(0, 40)}`);
    }
  });

program
  .command("verify")
  .description("保存している投稿を ID で確かめ、消えていたものをすべての写しから消す")
  .option("--force", "間隔を待たずに全件を確かめる")
  .option("--dry-run", "確かめるだけで、消さない・書かない")
  .action(async (opts: { force?: boolean; dryRun?: boolean }) => {
    const reports = await verify(cfg(), createAdapters(cfg()), { force: opts.force, dryRun: opts.dryRun });
    for (const r of reports) {
      console.log(`[verify] ${r.platform}（${r.scope}）: ${r.checked} 件 → 見つかった ${r.found}・消えていた ${r.deleted}・確かめられず ${r.unknown}${r.note ? `（${r.note}）` : ""}`);
    }
    if (!opts.dryRun) {
      // 設計 §5：verify の最後にも期限の処理を走らせる
      const e = await expire();
      console.log(`[expire] 投稿 ${e.posts}・反応 ${e.engagements}・墓標 ${e.buried}・分類のデータ ${e.coding}`);
    }
    if (reports.some((r) => r.unknown > 0)) process.exitCode = 1;
  });

program
  .command("forget <targets...>")
  .description("削除の依頼：<サービス>:<投稿 ID> か <サービス>:account:<アカウント ID> を、すべての写しから消し、墓標を残す")
  .action(async (targets: string[]) => {
    const r = await forget(targets);
    console.log(`[forget] 墓標を残し、データセット ${r.datasets} 件から投稿 ${r.posts}・反応 ${r.engagements}、分類のデータから ${r.coding} 件を消しました`);
  });

program
  .command("expire")
  .description("保持の期限を過ぎたレコードを消す")
  .action(async () => {
    const r = await expire();
    console.log(`[expire] 投稿 ${r.posts}・反応 ${r.engagements}・墓標に当たったもの ${r.buried}・分類のデータ ${r.coding}（データセット ${r.datasets} 件）`);
  });

program
  .command("maintain")
  .description("毎日の保守（track → verify → expire）。追跡は track.enabled のときだけ。SNS のデータが無ければ何もしない")
  .action(async () => {
    // 追跡は保守と同じ毎日の起動で動かす。失敗しても保守（削除の確かめ・期限）は続ける
    let trackOk = true;
    if (cfg().track.enabled) {
      try {
        trackOk = await trackOnce({});
      } catch (e) {
        trackOk = false;
        console.error(`[maintain] 追跡に失敗（保守は続ける）: ${(e as Error).message}`);
      }
    }
    if (!trackOk) process.exitCode = 1;
    const r = await maintain(() => ({ cfg: cfg(), adapters: adapters() }));
    if (!r) return;
    for (const v of r.verify) console.log(`[maintain] verify ${v.platform}（${v.scope}）: 消えていた ${v.deleted}・確かめられず ${v.unknown}`);
    const e = r.expire;
    console.log(`[maintain] expire: 投稿 ${e.posts}・反応 ${e.engagements}・墓標 ${e.buried}・分類 ${e.coding}`);
    if (r.verify.some((v) => v.unknown > 0)) process.exitCode = 1;
  });

/** 追跡（§7）。maintain からも呼ぶ。全部の記事が失敗したときだけ失敗を返す */
async function trackOnce(opts: { dryRun?: boolean; force?: boolean }): Promise<boolean> {
  const c = cfg();
  const r = await runTrack(
    c,
    {
      adapters: adapters(),
      loadArticles: () => loadArticlesFile(dataPath("news", "articles.json")).articles,
      analyze: runAnalyze,
    },
    opts,
  );
  if (!r.enabled || opts.dryRun) return true;
  if (r.results.length) {
    // §5：track の最後にも期限の処理を走らせる
    const e = await expire();
    console.log(`[track] 記事 ${r.results.length} 件（失敗 ${r.results.filter(articleFailed).length}・追跡を終えた ${r.finished}）／expire: 投稿 ${e.posts}・反応 ${e.engagements}`);
  }
  return !(r.results.length > 0 && r.results.every(articleFailed));
}

program
  .command("track")
  .description("採用したニュース記事の SNS での広がりを、初回と取り直しの回に集める（sns.yaml の track.enabled が true のとき）")
  .option("--dry-run", "外部に問い合わせず、選ぶ記事と検索の条件だけ出す")
  .option("--force", "失敗した回（やり直し待ち）を、期限を待たずに今すぐやり直す。終わった回はやり直さない")
  .option("--status", "待ち行列の状態を出すだけ")
  .action(async (opts: { dryRun?: boolean; force?: boolean; status?: boolean }) => {
    if (opts.status) {
      const t = loadTrack();
      const open = t.items.filter((i) => !i.doneAt);
      console.log(`[track] 記事 ${t.items.length} 件（追跡中 ${open.length}・終えた ${t.items.length - open.length}）  最後の実行 ${t.lastRun?.slice(0, 16) ?? "なし"}`);
      for (const i of open) {
        const rounds = i.rounds
          .filter((r) => !isTerminal(r.status))
          .map((r) => `${r.platform}#${r.round} ${r.status} ${r.dueAt.slice(0, 10)}${r.reason ? `（${r.reason.slice(0, 40)}）` : ""}`);
        console.log(`  ${i.articleId}  ${rounds.join(" / ")}`);
      }
      return;
    }
    if (!(await trackOnce(opts))) process.exitCode = 1;
  });

program
  .command("migrate")
  .description("古い形式（v1）のデータセットと分類のデータを v2 に移す。--apply を付けるまで数えるだけ")
  .option("--apply", "書き込む（先に古い道具の書き込みを止めておく）")
  .action(async (opts: { apply?: boolean }) => {
    const r = await migrate({ apply: Boolean(opts.apply) });
    const verb = opts.apply ? "移しました" : "移せます（--apply で書き込む）";
    console.log(`[migrate] データセット ${r.datasets} 件・投稿 ${r.posts}・反応 ${r.engagements}（墓標で除外 ${r.buried}）を隔離の状態で${verb}`);
    console.log(`[migrate] 分類: コードブック ${r.codebooks}・ラベル ${r.labels}（来歴不明）・下書き ${r.drafts}・Jev の答え ${r.jev}（本文が分からず除外 ${r.jevDropped}）`);
    if (opts.apply && r.datasets) console.log("[migrate] 次は bun run sns:verify で取り直す（取り直せた投稿から隔離が解ける。30 日で解けなければ消える）");
  });

registerClassify(program, cfg);

program.parseAsync().catch((e: Error) => {
  console.error(`[sns] ${e.message}`);
  process.exit(1);
});

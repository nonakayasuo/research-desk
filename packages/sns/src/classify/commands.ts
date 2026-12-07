// sns:classify のコマンド。標本 → 人のラベル（画面 /sns/label）→ Jev → 採点の順に進める

import fs from "node:fs";
import type { Command } from "commander";
import { DEFAULT_MODEL } from "@research-desk/jev/client";
import type { SnsConfig } from "../config.js";
import { datasetVersion, listDatasetIds, loadDataset } from "../store/dataset.js";
import { withLock } from "../store/lock.js";
import { listCodebooks, loadCodebook } from "./codebook.js";
import { renderClassifyReport } from "./report.js";
import { runJev } from "./run.js";
import { drawSample, seededRandom, shuffle } from "./sample.js";
import { assertV2, importDrafts, loadDrafts, loadJev, loadLabels, loadSample, loadSends, refreshSampleText, saveSample, saveSubset, writeReport } from "./store.js";

const LABEL_URL = (cb: string, extra = "") => `http://127.0.0.1:8770/sns/label?codebook=${cb}${extra}`;

async function refresh(cb: string): Promise<void> {
  const n = await withLock(() => refreshSampleText(cb));
  if (n) console.log(`[classify] 本文が変わった投稿 ${n} 件の標本を新しくしました（古い本文に付けたラベルと Jev の答えは採点から外れます）`);
}

export function registerClassify(program: Command, cfg: () => SnsConfig): void {
  const classify = program.command("classify").description("コードブック（config/codebooks/*.yaml）で投稿を分類する。標本 → 人のラベル（画面）→ Jev → 採点");

  classify
    .command("list")
    .description("コードブックの一覧")
    .action(() => {
      for (const id of listCodebooks()) {
        const cb = loadCodebook(id);
        const s = loadSample(id);
        console.log(`${id}  v${cb.version}  問い ${Object.keys(cb.questions).length}  標本 ${s?.items.length ?? 0}  ${cb.title}`);
      }
    });

  classify
    .command("sample <codebook>")
    .description("v2 のデータセットから無作為に標本を取る（隔離中の投稿は使わない）")
    .option("-n, --n <n>", "件数", "60")
    .option("--seed <seed>", "乱数の種", "1")
    .option("--datasets <ids>", "使うデータセット（カンマ区切り。既定はすべての v2）")
    .option("--lang <lang>", "言語で絞る")
    .option("--add", "既存の標本に足す")
    .action(async (id: string, opts: { n: string; seed: string; datasets?: string; lang?: string; add?: boolean }) => {
      const cb = loadCodebook(id);
      assertV2(cb.id);
      // データセットの読み込みから標本の保存までロックの中で行う（ロック待ちのあいだの削除の依頼を取りこぼさない）
      const sample = await withLock(() => {
        const ids = opts.datasets ? opts.datasets.split(",").map((s) => s.trim()) : listDatasetIds().filter((d) => datasetVersion(d) === 2);
        const datasets = ids.map((d) => {
          if (datasetVersion(d) !== 2) throw new Error(`${d} は v2 のデータセットではありません（先に sns:migrate）`);
          return loadDataset(d)!;
        });
        const existing = loadSample(cb.id);
        if (existing && !opts.add) throw new Error(`標本が既にあります（${existing.items.length} 件）。足すなら --add`);
        const s = drawSample(datasets, { codebook: cb.id, n: Number(opts.n), seed: Number(opts.seed), lang: opts.lang ?? null, existing });
        saveSample(s);
        return s;
      });
      const last = sample.draws.at(-1) as { n: number; population: number; seed: number };
      console.log(`[classify] 標本 ${sample.items.length} 件（今回 ${last.n} 件／母集団 ${last.population} 件、種 ${last.seed}）`);
      console.log(`[classify] ラベル付け: bun run dev → ${LABEL_URL(cb.id)}`);
    });

  classify
    .command("run <codebook>")
    .description("標本を Jev で分類する（classify.external_send に入ったサービスの本文だけを送る）")
    .option("--model <model>", "Jev のモデル", DEFAULT_MODEL)
    .option("--dry-run", "送らずに件数だけ")
    .action(async (id: string, opts: { model: string; dryRun?: boolean }) => {
      const cb = loadCodebook(id);
      assertV2(cb.id);
      await refresh(cb.id);
      const items = loadSample(cb.id)?.items ?? [];
      if (!items.length) throw new Error(`分類する投稿がありません。先に bun run sns:classify sample ${cb.id}`);
      if (opts.dryRun) {
        const allowed = items.filter((i) => cfg().classify.external_send.includes(i.platform)).length;
        console.log(`[classify] 標本 ${items.length} 件のうち送れるもの ${allowed} 件（--dry-run: API は呼ばない）`);
        return;
      }
      const apiKey = process.env.OPENROUTER_API_KEY;
      if (!apiKey) throw new Error("OPENROUTER_API_KEY がありません（.env）");
      const r = await runJev(cb, items, cfg(), { apiKey, model: opts.model });
      for (const f of r.failures) console.warn(`[classify] 失敗 ${f}`);
      console.log(`[classify] 問い合わせ ${r.asked}・再利用 ${r.reused}・送らなかった ${r.notAllowed + r.notLive}・失敗 ${r.failures.length}`);
    });

  classify
    .command("report <codebook>")
    .description("人のラベルを正解に Jev を採点し、report.md を書く（今の定義・本文で付けたラベルだけを使う）")
    .option("--coder <coder>", "正解にするコーダー", "main")
    .option("--model <model>", "採点する Jev のモデル", DEFAULT_MODEL)
    .option("--include-v1", "v1 から移したラベル（版が分からない）も、本文が同じなら使う")
    .action(async (id: string, opts: { coder: string; model: string; includeV1?: boolean }) => {
      const cb = loadCodebook(id);
      assertV2(cb.id);
      // 読み込みから書き出しまでロックの中で行う（そのあいだに消された投稿がレポートに残らないように）
      const file = await withLock(() => {
        const n = refreshSampleText(cb.id);
        if (n) console.log(`[classify] 本文が変わった投稿 ${n} 件の標本を新しくしました`);
        const sample = loadSample(cb.id);
        if (!sample) throw new Error(`標本がありません。先に bun run sns:classify sample ${cb.id}`);
        const text = renderClassifyReport({
          cb,
          sample,
          labels: loadLabels(cb.id),
          jev: loadJev(cb.id),
          drafts: loadDrafts(cb.id),
          sends: loadSends(cb.id),
          coder: opts.coder,
          model: opts.model,
          includeV1: opts.includeV1,
        });
        return writeReport(cb.id, text);
      });
      console.log(`[classify] レポート: ${file}`);
    });

  classify
    .command("subset <codebook> <name>")
    .description("付け直す投稿の一覧を作る（下書きを見ずに付け直して、下書きに引っ張られていないか確かめる）")
    .option("-n, --n <n>", "件数", "20")
    .option("--seed <seed>", "乱数の種", "1")
    .option("--coder <coder>", "元にするコーダー", "main")
    .option("--draft <state>", "shown（下書きを見せて付けた）/ hidden / any のうち、選ぶ元にするもの", "shown")
    .action(async (id: string, name: string, opts: { n: string; seed: string; coder: string; draft: string }) => {
      const cb = loadCodebook(id);
      assertV2(cb.id);
      const { keys, pool } = await withLock(() => {
        const sample = loadSample(cb.id);
        if (!sample) throw new Error(`標本がありません。先に bun run sns:classify sample ${cb.id}`);
        const mine = loadLabels(cb.id).coders[opts.coder] ?? {};
        const pool = sample.items
          .map((i) => i.key)
          .filter((k) => mine[k] && (opts.draft === "any" || (opts.draft === "shown") === Boolean(mine[k].draftUse)));
        const keys = shuffle(pool, seededRandom(Number(opts.seed))).slice(0, Number(opts.n));
        saveSubset(cb.id, { name, createdAt: new Date().toISOString(), seed: Number(opts.seed), from: `${opts.coder}:${opts.draft}`, keys });
        return { keys, pool };
      });
      console.log(`[classify] ${name}: ${keys.length} 件（元 ${pool.length} 件・種 ${opts.seed}）`);
      console.log(`[classify] 付け直し（下書きは出さない）: ${LABEL_URL(cb.id, `&coder=blind&subset=${name}`)}`);
    });

  classify
    .command("drafts <codebook> <file>")
    .description("下書きを取り込む（{ \"<platform:id>\": { 問い: 答え } } の JSON）。正解ではなく、画面に提案として出すだけ")
    .requiredOption("--by <name>", "下書きの作り手（例: claude）")
    .action(async (id: string, file: string, opts: { by: string }) => {
      const cb = loadCodebook(id);
      const r = await importDrafts(cb, JSON.parse(fs.readFileSync(file, "utf8")), opts.by);
      console.log(`[classify] 下書き ${r.saved} 件（標本に無い・答えが欠けている ${r.skipped.length} 件は飛ばした）`);
    });

}

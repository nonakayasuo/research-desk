// v1（移植元の形式）から v2 へ移す（§3・§10）。1 回だけ・書き込む。--apply を付けないと数えるだけ。
//
// - v1 には投稿ごとの取得日時が無いので、投稿・反応は lastFetchedAt: null・expiresAt: null の「隔離」で移す。
//   隔離は、投稿は sns:verify の lookup で、反応は次の展開で同じ反応が見えたときに解ける。30 日で解けなければ消える
// - 標本・人のラベル・下書き・Jev の答えも移す。ラベルにはコードブックの版も前処理の記録も無いので「来歴不明」にする
// - 墓標に当たるものは移さない
// 移す前に、古い道具の書き込みを止めておくこと（同じデータに 2 つの道具が書かない）

import fs from "node:fs";
import path from "node:path";
import { accountKey, engagementKey, postKey, type DatasetKind, type DatasetMeta, type FetchedEngagement, type FetchedPost, type Platform, type SnsEngagement, type SnsPost } from "../types.js";
import { CODING_FILES, listCodebookDirs, type CodingDrafts, type CodingJev, type CodingLabels, type CodingSample, type CodingSubset } from "./coding.js";
import { DERIVED_FILES, datasetVersion, listDatasetIds, readJson, readJsonl, recount, removeFile, textHash, writeJson, writeJsonl, type Dataset } from "./dataset.js";
import { withLock } from "./lock.js";
import { codingDir, datasetDir, safeSnsPath } from "./paths.js";
import { isEngagementBuried, isPostBuried, loadTombstones, withoutBuriedRefs } from "./tombstones.js";

type V1Meta = {
  id: string;
  kind: DatasetKind;
  label: string;
  queries?: Partial<Record<Platform, string>>;
  articleId?: string | null;
  articleUrl?: string | null;
  sourceDomain?: string | null;
  lang?: string | null;
  since: string;
  until?: string | null;
  collectedAt: string;
};
type V1Post = FetchedPost & { origin?: "search" | "expand" };

export type MigrateReport = {
  datasets: number;
  posts: number;
  engagements: number;
  /** 墓標に当たって移さなかった件数 */
  buried: number;
  codebooks: number;
  labels: number;
  drafts: number;
  jev: number;
  /** 本文が分からず移せなかった Jev の答え */
  jevDropped: number;
};

export async function migrate(opts: { apply: boolean; now?: Date; log?: (m: string) => void }): Promise<MigrateReport> {
  const now = (opts.now ?? new Date()).toISOString();
  const run = () => {
    const report: MigrateReport = { datasets: 0, posts: 0, engagements: 0, buried: 0, codebooks: 0, labels: 0, drafts: 0, jev: 0, jevDropped: 0 };
    const tombstones = loadTombstones();
    /** platform:id → 本文と投稿者（標本・Jev の答えに textHash と投稿者を付けるため） */
    const known = new Map<string, { text: string; authorId: string }>();

    for (const id of listDatasetIds()) {
      const dir = datasetDir(id);
      if (datasetVersion(id) !== 1) {
        if (datasetVersion(id) === 2) for (const p of readJsonl<SnsPost>(path.join(dir, "posts.jsonl"))) known.set(postKey(p), p);
        continue;
      }
      const v1 = readJson<V1Meta>(path.join(dir, "meta.json"))!;
      const posts: SnsPost[] = [];
      for (const p of readJsonl<V1Post>(path.join(dir, "posts.jsonl"))) {
        known.set(postKey(p), { text: p.text ?? "", authorId: p.authorId });
        if (isPostBuried(tombstones, p)) {
          report.buried++;
          continue;
        }
        const { origin, ...rest } = p;
        posts.push({
          // 消した投稿・アカウントへの返信・引用の参照も移さない
          ...withoutBuriedRefs({ ...rest, refs: rest.refs ?? [] }, tombstones),
          origins: origin ? [origin] : [],
          observations: [],
          textHash: textHash(p.text ?? ""),
          firstFetchedAt: null,
          lastFetchedAt: null,
          expiresAt: null,
        });
      }
      const seen = new Set<string>();
      const engagements: SnsEngagement[] = [];
      for (const e of readJsonl<FetchedEngagement>(path.join(dir, "engagements.jsonl"))) {
        if (isEngagementBuried(tombstones, e)) {
          report.buried++;
          continue;
        }
        if (seen.has(engagementKey(e))) continue;
        seen.add(engagementKey(e));
        engagements.push({ ...e, observations: [], firstFetchedAt: null, lastFetchedAt: null, expiresAt: null });
      }
      const meta: DatasetMeta = {
        schemaVersion: 2,
        id: v1.id,
        kind: v1.kind,
        label: v1.label,
        articleId: v1.articleId ?? null,
        articleUrl: v1.articleUrl ?? null,
        sourceDomain: v1.sourceDomain ?? null,
        lang: v1.lang ?? null,
        dataRevision: 1,
        createdAt: v1.collectedAt,
        updatedAt: now,
        migratedAt: now,
        runs: [],
        counts: {},
        legacy: { since: v1.since, until: v1.until ?? null, collectedAt: v1.collectedAt, queries: v1.queries ?? {} },
      };
      meta.counts = recount({ meta, posts, engagements } as Dataset);
      report.datasets++;
      report.posts += posts.length;
      report.engagements += engagements.length;
      if (opts.apply) {
        for (const f of DERIVED_FILES) removeFile(path.join(dir, f));
        writeJsonl(path.join(dir, "posts.jsonl"), posts);
        writeJsonl(path.join(dir, "engagements.jsonl"), engagements);
        writeJson(path.join(dir, "meta.json"), meta);
      }
    }

    const buried = (key: string, authorId: string | null) => {
      if (tombstones.posts.has(key)) return true;
      const platform = key.slice(0, key.indexOf(":")) as Platform;
      return authorId !== null && tombstones.accounts.has(accountKey(platform, authorId));
    };

    for (const cb of listCodebookDirs()) {
      const dir = codingDir(cb);
      const sample = readJson<CodingSample>(path.join(dir, CODING_FILES.sample));
      if (!sample || sample.schemaVersion === 2) continue;
      report.codebooks++;
      const hashOf = new Map<string, string>();
      const authorOf = (key: string) => known.get(key)?.authorId ?? null;
      const items = sample.items
        .filter((i) => !buried(i.key, authorOf(i.key)))
        .map((i) => {
          const h = textHash(i.text ?? "");
          hashOf.set(i.key, h);
          return { ...i, textHash: h, authorId: authorOf(i.key) };
        });
      const keep = (key: string) => !buried(key, authorOf(key));

      const labels = readJson<CodingLabels>(path.join(dir, CODING_FILES.labels));
      if (labels) {
        for (const [coder, mine] of Object.entries(labels.coders)) {
          const next: CodingLabels["coders"][string] = {};
          for (const [key, l] of Object.entries(mine)) {
            if (!keep(key)) continue;
            next[key] = { ...l, textHash: hashOf.get(key) ?? null, provenance: "v1-unknown" };
            report.labels++;
          }
          labels.coders[coder] = next;
        }
        labels.schemaVersion = 2;
      }

      const drafts = readJson<CodingDrafts>(path.join(dir, CODING_FILES.drafts));
      if (drafts) {
        const next: CodingDrafts["drafts"] = {};
        for (const [key, answers] of Object.entries(drafts.drafts)) {
          if (!keep(key)) continue;
          next[key] = { answers, textHash: hashOf.get(key) ?? null };
          report.drafts++;
        }
        Object.assign(drafts, { schemaVersion: 2, provenance: "v1-unknown", drafts: next });
      }

      const jev = readJson<CodingJev>(path.join(dir, CODING_FILES.jev));
      if (jev) {
        const next: CodingJev["results"] = {};
        for (const [key, r] of Object.entries(jev.results)) {
          // v1 は標本の本文（の先頭 2,000 字）を送っていた。標本に無い答えは、送った本文を確かめられないので移さない
          const h = hashOf.get(key) ?? null;
          if (!keep(key) || h === null) {
            report.jevDropped++;
            continue;
          }
          next[key] = { ...r, textHash: h };
          report.jev++;
        }
        // 問いのハッシュ（questionsHash）は残す。今のコードブックと一致する答えだけを、分類の PR で使う
        Object.assign(jev, { schemaVersion: 2, provenance: "v1", inputNote: "v1: 標本の本文の先頭 2,000 字を送った", results: next });
      }

      const subsetsDir = safeSnsPath(path.join(dir, "subsets"));
      const subsets = fs.existsSync(subsetsDir)
        ? fs
            .readdirSync(subsetsDir)
            .filter((f) => f.endsWith(".json"))
            .map((f) => ({ file: path.join(subsetsDir, f), data: readJson<CodingSubset>(path.join(subsetsDir, f))! }))
        : [];

      if (opts.apply) {
        for (const s of subsets) {
          const keys = s.data.keys.filter(keep);
          if (keys.length !== s.data.keys.length) writeJson(s.file, { ...s.data, keys });
        }
        if (labels) writeJson(path.join(dir, CODING_FILES.labels), labels);
        if (drafts) writeJson(path.join(dir, CODING_FILES.drafts), drafts);
        if (jev) writeJson(path.join(dir, CODING_FILES.jev), jev);
        removeFile(path.join(dir, CODING_FILES.report));
        // 標本は最後に書く（schemaVersion: 2 が付いたら移し終わった印）
        writeJson(path.join(dir, CODING_FILES.sample), { ...sample, schemaVersion: 2, items });
      }
    }
    return report;
  };
  return opts.apply ? withLock(run) : run();
}

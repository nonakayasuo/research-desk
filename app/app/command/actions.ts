"use server";

import { buildNewsState } from "../news/state";
import { buildPapersState } from "@research-desk/papers/store/inbox";
import { listDatasetsForView } from "@research-desk/sns/view";
import { loadModules } from "@research-desk/shared";
import { loadLibrary } from "@research-desk/papers/store/collections";
import { inTab, TABS, type Tab } from "../paper-view";

/** ⌘K で探す相手。画面に出す最小限の欄だけを渡す */
export type CommandIndex = {
  papers: { id: string; title: string; status: string; year: number | null; tab: Tab }[];
  news: { id: string; title: string; status: string; source: string }[];
  datasets: { id: string; label: string }[];
  collections: { id: string; name: string }[];
};

export async function getCommandIndexAction(): Promise<CommandIndex> {
  const papers = safe(() =>
    buildPapersState().papers.map((p) => ({
      id: p.id,
      title: p.title,
      status: p.status,
      year: p.year,
      // 未処理でも除外指定・メタデータ破損のものは「未処理」タブに出ないので、出るタブを選んで開く
      tab: TABS.find((t) => t.key !== "all" && inTab(t.key, p))?.key ?? ("all" as Tab),
    })),
  );
  // 切った機能（ニュース・SNS）のものは探さない
  const modules = loadModules();
  const news = safe(() =>
    (modules.news ? buildNewsState() : { articles: [] }).articles.map((a) => ({
      id: a.id,
      title: a.title,
      status: a.status,
      source: a.sourceName ?? a.sourceDomain ?? "媒体不明",
    })),
  );
  const datasets = safe(() => (modules.sns ? listDatasetsForView() : []).map((d) => ({ id: d.id, label: d.label })));
  const collections = safe(() => loadLibrary().collections.map((c) => ({ id: c.id, name: c.name })));
  return { papers, news, datasets, collections };
}

/** どれかが読めなくても（設定やデータがまだ無いなど）、ほかは探せるようにする */
function safe<T>(f: () => T[]): T[] {
  try {
    return f();
  } catch (e) {
    console.warn(`[command] 読めませんでした: ${(e as Error).message}`);
    return [];
  }
}

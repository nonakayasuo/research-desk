"use server";

import { restoreArticle, updateArticle, type ArticleSnapshot } from "@research-desk/news/store";
import type { NewsStatus } from "@research-desk/news/types";
import { buildNewsState } from "./state";

const STATUSES: NewsStatus[] = ["new", "queued", "reviewed", "rejected"];

/** 状態の変更とメモの追記。status を省くとメモだけ足す */
export async function updateArticleAction(id: string, change: { status?: NewsStatus; memo?: string }) {
  if (change.status !== undefined && !STATUSES.includes(change.status)) {
    throw new Error(`invalid status: ${change.status}`);
  }
  updateArticle(id, change);
  // 採用・却下で「採用した記事に近い」の学習が変わるので、点数ごと取り直して返す
  return buildNewsState();
}

/** 「元に戻す」。変更の後（after）から動いていたら断る */
export async function restoreArticleAction(id: string, prev: ArticleSnapshot, after: ArticleSnapshot) {
  for (const s of [prev.status, after.status]) {
    if (!STATUSES.includes(s)) throw new Error(`invalid status: ${s}`);
  }
  restoreArticle(id, prev, after);
  return buildNewsState();
}

export async function getNewsStateAction() {
  return buildNewsState();
}

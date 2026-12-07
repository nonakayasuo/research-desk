"use server";

import { restorePaper, updatePaper, type PaperSnapshot } from "@research-desk/papers/store/status";
import {
  buildPapersState,
  previewPriority,
  saveCollectorSettings,
  type CollectorSettings,
} from "@research-desk/papers/store/inbox";
import type { PaperStatus } from "@research-desk/papers/types";

const STATUSES: PaperStatus[] = ["new", "queued", "reviewed", "rejected"];

/** 状態の変更とメモの追記。status を省くとメモだけ足す */
export async function updatePaperAction(id: string, change: { status?: PaperStatus; memo?: string }) {
  if (change.status !== undefined && !STATUSES.includes(change.status)) {
    throw new Error(`invalid status: ${change.status}`);
  }
  return updatePaper(id, change);
}

/** 「元に戻す」。変更の後（after）から動いていたら断る */
export async function restorePaperAction(id: string, prev: PaperSnapshot, after: PaperSnapshot) {
  for (const s of [prev.status, after.status]) {
    if (!STATUSES.includes(s)) throw new Error(`invalid status: ${s}`);
  }
  return restorePaper(id, prev, after);
}

/** 画面を保ったまま取り直す（CLI で収集した後・Discord から取り込んだ後の反映用） */
export async function getPapersStateAction() {
  return buildPapersState();
}

export async function previewPriorityAction(minPriority: number) {
  return previewPriority(minPriority);
}

export async function saveSettingsAction(patch: Partial<CollectorSettings>) {
  return saveCollectorSettings(patch);
}

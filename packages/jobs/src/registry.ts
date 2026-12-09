// 画面から動かせる仕事の一覧（docs/gui-design.md §2.1）。
// 中身はいまの CLI。ここでは「どのスクリプトを、どの引数で動かすか」と、定期実行の既定だけを持つ。

import fs from "node:fs";
import { configPath, loadModules, type Modules } from "@research-desk/shared";

export type JobId = "candidates" | "sns-maintain";

/** 毎週（weekday あり）か毎日（weekday なし）。時刻はこのパソコンの時計で数える */
export type ScheduleTime = { weekday?: number; hour: number; minute: number };

export type JobDef = {
  id: JobId;
  label: string;
  description: string;
  /** 設定によって説明を変えるとき（画面に出す直前に呼ぶ） */
  describe?: () => string;
  /** 追加の機能の仕事。その機能を切っていれば、画面に出さず、予定でも動かさない */
  module?: keyof Modules;
  /** リポジトリ直下から見たスクリプトと引数。手で動かすとき */
  manualArgs: string[];
  /** 定期実行（画面の中の予定・launchd）で動かすとき */
  scheduledArgs: string[];
  /** 定期実行の既定。weekly なら weekday を持つ */
  every: "weekly" | "daily";
  defaultTime: ScheduleTime;
};

export const JOBS: JobDef[] = [
  {
    id: "candidates",
    label: "候補を集めて届ける",
    description: "論文とニュースを集め、候補を届けます。",
    describe: () =>
      candidatesDelivery() === "app"
        ? "論文とニュースを集め、選んだ候補を論文・ニュースの「未処理」（受信箱）に届けます。届いた候補は画面で採用・却下します。"
        : "論文とニュースを集め、候補を Discord に届けます。前回までに 👍 が付いた候補を「採用」に入れます。",
    // 手で押したときは、今週もう送っていても動かす（送り済みの候補は二度送らない）
    manualArgs: ["packages/candidates/src/send.ts", "--force"],
    scheduledArgs: ["packages/candidates/src/send.ts"],
    every: "weekly",
    defaultTime: { weekday: 0, hour: 7, minute: 30 },
  },
  {
    id: "sns-maintain",
    module: "sns",
    label: "SNS の保守",
    description: "集めた投稿が消されていないかを確かめ、保存の期限を過ぎたものを消します。追跡を有効にしていれば、採用したニュースの広がりも集めます。",
    manualArgs: ["packages/sns/src/cli.ts", "maintain"],
    scheduledArgs: ["packages/sns/src/cli.ts", "maintain"],
    every: "daily",
    defaultTime: { hour: 6, minute: 45 },
  },
];

/** 候補の届け先（candidates.json の delivery。書いていなければ Discord。packages/candidates の deliveryOf と同じ決まり） */
export function candidatesDelivery(): "app" | "discord" {
  try {
    return JSON.parse(fs.readFileSync(configPath("candidates.json"), "utf8")).delivery === "app" ? "app" : "discord";
  } catch {
    // 設定がまだ無い（新しく始める人の雛形は app）
    return "app";
  }
}

/** いま使っている機能の仕事（切った機能の仕事は除く） */
export function enabledJobs(modules: Modules = loadModules()): JobDef[] {
  return JOBS.filter((j) => !j.module || modules[j.module]);
}

export function jobDef(id: string): JobDef | null {
  return JOBS.find((j) => j.id === id) ?? null;
}

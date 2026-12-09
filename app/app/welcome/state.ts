import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { jobsView, launchdInstalled } from "@research-desk/jobs/launch";
import { loadSchedule } from "@research-desk/jobs/schedule";
import { SERVICES } from "@research-desk/settings/keys";
import { keyWhere } from "@research-desk/settings/env-file";
import { isExampleTopic, loadTheme } from "@research-desk/settings/theme";
import { dataDir, dataDirSource, dataPath, isDemo, loadAppSettings } from "@research-desk/shared";

// 初めて開いたときの案内（docs/gui-design.md §2.5）

/** まだ何も集めていなくて、案内も済ませていなければ、案内を出す */
export function needsWelcome(): boolean {
  if (isDemo() || loadAppSettings().welcomed) return false;
  return !fs.existsSync(dataPath("papers", "papers.json")) && !fs.existsSync(dataPath("news", "articles.json"));
}

/** ホームの下なら ~/… と短く見せる */
function tildify(p: string): string {
  const home = os.homedir();
  return p === home || p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p;
}

export type WelcomeStep = { key: string; title: string; status: string; done: boolean; optional?: boolean; href: string; linkLabel: string };

/** 自分のテーマで始めるまでの手順と、いまどこまで済んでいるか */
export function welcomeSteps(): WelcomeStep[] {
  const source = dataDirSource();
  let topic = "";
  let queries = 0;
  let delivery: "app" | "discord" = "app";
  try {
    const t = loadTheme();
    topic = t.papers.topic;
    queries = t.papers.queries.reduce((n, q) => n + q.openalex.length + q.arxiv.length, 0);
    delivery = t.candidates.delivery;
  } catch {
    // 設定がまだ読めない
  }
  const keys = SERVICES.flatMap((s) => s.fields).filter((f) => keyWhere(f.name).state !== "unset").length;
  const sched = loadSchedule();
  const scheduled = Object.values(sched.jobs).some((j) => j?.enabled) || launchdInstalled("candidates");
  const last = jobsView().find((j) => j.id === "candidates")?.last ?? null;
  const discordReady = keyWhere("RESEARCH_CANDIDATES_WEBHOOK_URL").state !== "unset";
  return [
    {
      key: "data",
      title: "データを置く場所を決める",
      status: `いま：${tildify(dataDir())}${source === "default" ? "（既定。このままでもかまいません）" : ""}`,
      done: source !== "default",
      optional: true,
      href: "/settings?tab=data",
      linkLabel: "置き場所を選ぶ",
    },
    {
      key: "theme",
      title: "研究テーマを書く",
      status: isExampleTopic(topic)
        ? "まだ書いていません。研究テーマ（英語で 1〜2 文）と、論文の検索語を書きます"
        : queries === 0
          ? `テーマ：${topic}（論文の検索語がまだありません）`
          : `テーマ：${topic}（論文の検索語 ${queries} 個）`,
      done: !isExampleTopic(topic) && queries > 0,
      href: "/settings?tab=theme",
      linkLabel: "テーマ・分類・検索語を書く",
    },
    {
      key: "keys",
      title: "鍵を入れる",
      status: keys ? `入れた鍵：${keys} 個` : "鍵が無くても、論文は集められます",
      done: keys > 0,
      optional: true,
      href: "/settings",
      linkLabel: "鍵を入れる",
    },
    {
      key: "delivery",
      title: "候補の届け先を選ぶ",
      status: delivery === "app" ? "届け先：この画面の受信箱" : discordReady ? "届け先：Discord" : "届け先：Discord（Webhook の URL がまだ入っていません）",
      done: delivery === "app" || discordReady,
      href: "/settings?tab=theme",
      linkLabel: "届け先を選ぶ",
    },
    {
      key: "first",
      title: "最初の候補を集める",
      status: last ? `最後に動いた：${new Date(last.startedAt).toLocaleString("ja-JP")}（${last.status === "success" ? "成功" : last.status === "running" ? "動いています" : "うまくいきませんでした"}）` : "まだ動かしていません。数分かかります",
      done: last?.status === "success",
      href: "/jobs",
      linkLabel: "「仕事」で様子を見る",
    },
    {
      key: "schedule",
      title: "毎週、決まった時刻に動かす",
      status: scheduled ? "予定が入っています" : "まだ入っていません",
      done: scheduled,
      href: "/jobs",
      linkLabel: "予定を入れる",
    },
  ];
}

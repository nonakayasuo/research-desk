"use server";

import { startJob } from "@research-desk/jobs/launch";
import { endDemo, loadAppSettings, saveAppSettings, startDemo } from "@research-desk/shared";
import { redirect } from "next/navigation";
import { welcomeSteps } from "./state";

export async function startDemoAction(): Promise<void> {
  startDemo();
  redirect("/");
}

export async function endDemoAction(): Promise<void> {
  endDemo();
  redirect("/welcome");
}

/** 案内を済ませた（自分のテーマで始める）。以後、空のときも案内に飛ばさない */
export async function markWelcomedAction(): Promise<void> {
  saveAppSettings({ ...loadAppSettings(), welcomed: true });
}

export async function runFirstAction(): Promise<{ ok: boolean; message: string }> {
  // 検索語が無いまま動かしても何も集まらないので、先に言う（仕事のほうでも止める）
  if (!welcomeSteps().find((s) => s.key === "theme")?.done) return { ok: false, message: "先に「研究テーマを書く」で、研究テーマと論文の検索語を書いてください" };
  saveAppSettings({ ...loadAppSettings(), welcomed: true });
  return startJob("candidates");
}

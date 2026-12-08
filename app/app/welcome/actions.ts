"use server";

import { startJob } from "@research-desk/jobs/launch";
import { endDemo, loadAppSettings, saveAppSettings, startDemo } from "@research-desk/shared";
import { redirect } from "next/navigation";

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
  saveAppSettings({ ...loadAppSettings(), welcomed: true });
  return startJob("candidates");
}

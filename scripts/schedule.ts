/**
 * 定期実行を macOS の launchd に登録する。
 *
 *   - 毎週の候補送信（bun run candidates）: 日曜 7:30（失敗時のため 12:30・18:30 にも）
 *   - SNS の毎日の保守（bun run sns:maintain）: 毎日 6:45。ニュースの追跡（track.enabled のとき）・削除の確かめ・保持の期限の処理。SNS のデータが無ければ何もしない
 *
 *   bun run schedule:install                  # 両方を登録
 *   bun run schedule:install --weekday 1      # 候補送信の曜日を変える（0=日 1=月 … 6=土）
 *   bun run schedule:uninstall                # 両方を外す
 *
 * 送信済みかどうかは posted.json の lastRun で判定するので、同じ週に何度起動しても二重には送らない。
 *
 * どちらも packages/jobs/src/run-job.ts で包んで動かす。画面の「仕事」に結果とログが出て、画面の中の予定と重なっても同時に一つだけ動く。
 * 画面の中の予定（「仕事」の画面）だけで足りるなら、launchd は入れなくてよい（Windows はそちら）。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { enabledJobs, type JobId } from "../packages/jobs/src/registry.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const uid = process.getuid?.() ?? 501;
const RUN_JOB = path.join(ROOT, "packages", "jobs", "src", "run-job.ts");
const WEEKDAY_NAMES = ["日", "月", "火", "水", "木", "金", "土"];
const wdArg = process.argv.indexOf("--weekday");
const WEEKDAY = wdArg >= 0 ? Number(process.argv[wdArg + 1]) : 0;
if (!Number.isInteger(WEEKDAY) || WEEKDAY < 0 || WEEKDAY > 6) {
  console.error("--weekday は 0（日）〜 6（土）で指定してください");
  process.exit(1);
}

if (process.platform !== "darwin") {
  console.error("launchd は macOS だけ。ほかの OS では cron などで `bun run candidates` を週 1 回、`bun run sns:maintain` を毎日呼んでください");
  process.exit(1);
}

type Job = { id: JobId; label: string; args: string[]; times: { weekday?: number; hour: number; minute: number }[]; log: string; describe: string };

const JOBS: Job[] = [
  {
    id: "candidates",
    label: "dev.research-desk.candidates",
    args: [RUN_JOB, "candidates", "--trigger", "launchd"],
    times: [7, 12, 18].map((hour) => ({ weekday: WEEKDAY, hour, minute: 30 })),
    log: path.join(ROOT, "candidates.log"),
    describe: `毎週${WEEKDAY_NAMES[WEEKDAY]}曜 7:30（12:30・18:30 は失敗時の再試行）`,
  },
  {
    id: "sns-maintain",
    label: "dev.research-desk.sns-maintain",
    args: [RUN_JOB, "sns-maintain", "--trigger", "launchd"],
    times: [{ hour: 6, minute: 45 }],
    log: path.join(ROOT, "sns-maintain.log"),
    describe: "毎日 6:45（SNS の削除の確かめと保持の期限。データが無ければ何もしない）",
  },
];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const plistPath = (job: Job) => path.join(os.homedir(), "Library", "LaunchAgents", `${job.label}.plist`);

function bootout(job: Job) {
  try {
    execFileSync("launchctl", ["bootout", `gui/${uid}/${job.label}`], { stdio: "ignore" });
  } catch {
    // 未登録なら何もしない
  }
}

function plist(job: Job): string {
  const times = job.times
    .map(
      (t) =>
        `    <dict>${t.weekday === undefined ? "" : `<key>Weekday</key><integer>${t.weekday}</integer>`}<key>Hour</key><integer>${t.hour}</integer><key>Minute</key><integer>${t.minute}</integer></dict>`,
    )
    .join("\n");
  const args = [process.execPath, ...job.args].map((a) => `    <string>${esc(a)}</string>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${job.label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/caffeinate</string>
    <string>-i</string>
${args}
  </array>
  <key>WorkingDirectory</key><string>${esc(ROOT)}</string>
  <key>StartCalendarInterval</key>
  <array>
${times}
  </array>
  <key>StandardOutPath</key><string>${esc(job.log)}</string>
  <key>StandardErrorPath</key><string>${esc(job.log)}</string>
</dict>
</plist>
`;
}

// 切った機能の仕事（SNS を切っていれば sns-maintain）は登録しない。登録済みなら外す
const enabled = new Set(enabledJobs().map((j) => j.id));
for (const job of JOBS) {
  const file = plistPath(job);
  if (process.argv.includes("--uninstall") || !enabled.has(job.id)) {
    bootout(job);
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
      console.log(`外しました: ${file}${enabled.has(job.id) ? "" : "（機能を切っているため）"}`);
    }
    continue;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  bootout(job);
  fs.writeFileSync(file, plist(job));
  execFileSync("launchctl", ["bootstrap", `gui/${uid}`, file]);
  console.log(`登録しました: ${job.describe} ${file}（ログ: ${job.log}）`);
}

/**
 * 毎週の候補送信（bun run candidates）を macOS の launchd に登録する。
 *
 *   bun run schedule:install                  # 日曜 7:30（失敗時のため 12:30・18:30 にも）に登録
 *   bun run schedule:install --weekday 1      # 曜日を変える（0=日 1=月 … 6=土）
 *   bun run schedule:uninstall   # 登録を外す
 *
 * 送信済みかどうかは posted.json の lastRun で判定するので、同じ週に何度起動しても二重には送らない。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "dev.research-desk.candidates";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLIST = path.join(os.homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const LOG = path.join(ROOT, "candidates.log");
const uid = process.getuid?.() ?? 501;
const WEEKDAY_NAMES = ["日", "月", "火", "水", "木", "金", "土"];
const wdArg = process.argv.indexOf("--weekday");
const WEEKDAY = wdArg >= 0 ? Number(process.argv[wdArg + 1]) : 0;
if (!Number.isInteger(WEEKDAY) || WEEKDAY < 0 || WEEKDAY > 6) {
  console.error("--weekday は 0（日）〜 6（土）で指定してください");
  process.exit(1);
}

if (process.platform !== "darwin") {
  console.error("launchd は macOS だけ。ほかの OS では cron などで `bun run candidates` を週 1 回呼んでください");
  process.exit(1);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const at = (h: number, m: number) =>
  `    <dict><key>Weekday</key><integer>${WEEKDAY}</integer><key>Hour</key><integer>${h}</integer><key>Minute</key><integer>${m}</integer></dict>`;

function bootout() {
  try {
    execFileSync("launchctl", ["bootout", `gui/${uid}/${LABEL}`], { stdio: "ignore" });
  } catch {
    // 未登録なら何もしない
  }
}

if (process.argv.includes("--uninstall")) {
  bootout();
  if (fs.existsSync(PLIST)) fs.unlinkSync(PLIST);
  console.log(`外しました: ${PLIST}`);
} else {
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/caffeinate</string>
    <string>-i</string>
    <string>${esc(process.execPath)}</string>
    <string>${esc(path.join(ROOT, "packages", "candidates", "src", "send.ts"))}</string>
  </array>
  <key>WorkingDirectory</key><string>${esc(ROOT)}</string>
  <key>StartCalendarInterval</key>
  <array>
${at(7, 30)}
${at(12, 30)}
${at(18, 30)}
  </array>
  <key>StandardOutPath</key><string>${esc(LOG)}</string>
  <key>StandardErrorPath</key><string>${esc(LOG)}</string>
</dict>
</plist>
`;
  fs.mkdirSync(path.dirname(PLIST), { recursive: true });
  bootout();
  fs.writeFileSync(PLIST, plist);
  execFileSync("launchctl", ["bootstrap", `gui/${uid}`, PLIST]);
  console.log(`登録しました: 毎週${WEEKDAY_NAMES[WEEKDAY]}曜 7:30（12:30・18:30 は失敗時の再試行） ${PLIST}（ログ: ${LOG}）`);
}

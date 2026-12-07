/**
 * research desk の画面を開く。起動していなければ `bun run dev` を起動し、応答を待ってから開く。
 *
 * Usage: bun run open
 * RESEARCH_DESK_NO_OPEN=1 でブラウザを開かない。
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const URL = "http://localhost:8770/";

async function reachable(): Promise<boolean> {
  try {
    await fetch(URL, { method: "HEAD" });
    return true;
  } catch {
    return false;
  }
}

function openInBrowser() {
  if (process.env.RESEARCH_DESK_NO_OPEN) return;
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  spawn(cmd, [URL], { stdio: "ignore" });
}

if (await reachable()) {
  console.log(`起動済みの画面を開きます: ${URL}`);
  openInBrowser();
} else {
  console.log(`起動します: ${URL}`);
  const dev = spawn(process.execPath, ["run", "dev"], { cwd: ROOT, stdio: "inherit" });
  dev.on("exit", (code) => process.exit(code ?? 0));
  // 起動直後は接続を拒否されるので、応答が返るまで待つ（初回はページのコンパイル分かかる）
  for (let i = 0; i < 120 && !(await reachable()); i++) {
    await new Promise((r) => setTimeout(r, 500));
  }
  openInBrowser();
}

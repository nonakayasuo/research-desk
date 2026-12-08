// テストの前に必ず読み込まれる（bunfig.toml の [test] preload）。
// データの置き場所を一時フォルダにして、どこから bun test を起動しても本物のデータに触れないようにする
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.RESEARCH_DESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "research-desk-test-"));
// 画面の設定（データの置き場所など）も、ホームの本物ではなく一時フォルダのものを読む
process.env.RESEARCH_DESK_SETTINGS = path.join(process.env.RESEARCH_DESK_DATA, "app-settings.json");

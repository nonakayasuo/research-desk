/**
 * 設定の雛形（examples/config/）を、データの置き場所の config/ に写す。既にあるファイルは触らない。
 *
 *   bun run init
 */
import fs from "node:fs";
import path from "node:path";
import { dataPath, EXAMPLES_CONFIG_DIR } from "@research-desk/shared";

const dir = dataPath("config");
fs.mkdirSync(dir, { recursive: true });
for (const name of fs.readdirSync(EXAMPLES_CONFIG_DIR)) {
  const to = path.join(dir, name);
  if (fs.existsSync(to)) {
    console.log(`そのまま: ${to}`);
    continue;
  }
  fs.copyFileSync(path.join(EXAMPLES_CONFIG_DIR, name), to);
  console.log(`写した:   ${to}`);
}
console.log("\n次は papers.yaml・news.yaml・candidates.json を自分の研究テーマに合わせて書き換える（README の「はじめかた」）");

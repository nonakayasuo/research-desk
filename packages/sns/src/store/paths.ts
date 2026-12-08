import fs from "node:fs";
import path from "node:path";
import { dataPath } from "@research-desk/shared";

/** $RESEARCH_DESK_DATA/sns。呼ぶたびに環境変数から求める（テストで置き場所を変えられるように） */
export const snsRoot = () => dataPath("sns");
export const datasetsRoot = () => path.join(snsRoot(), "data");
export const codingRoot = () => path.join(snsRoot(), "coding");
export const tombstonesFile = () => path.join(snsRoot(), "tombstones.jsonl");
export const stateFile = () => path.join(snsRoot(), "state.json");
/** ニュースの追跡の待ち行列と回の状態（§7） */
export const trackFile = () => path.join(snsRoot(), "track.json");

/** データセット ID に使える文字（日本語の語も使う）。パスの区切りや .. は通さない */
const ID_RE = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,119}$/u;
const NAME_RE = /^[\w-]{1,80}$/;

/** シンボリックリンクなら止める（リンクをたどって sns/ の外を読み書きしないように） */
function noLink(p: string): void {
  try {
    if (fs.lstatSync(p).isSymbolicLink()) throw new Error(`シンボリックリンクは使えません: ${p}`);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}

/**
 * sns/ の下のファイルを読み書きする前に呼ぶ。sns/ 自身から対象まで、途中にシンボリックリンクが無いことを確かめる。
 * sns/ の外のパスは止める
 */
export function safeSnsPath(p: string): string {
  const root = path.resolve(snsRoot());
  const abs = path.resolve(p);
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error(`SNS の置き場所の外は扱いません: ${p}`);
  let cur = root;
  noLink(cur);
  for (const part of path.relative(root, abs).split(path.sep).filter(Boolean)) {
    cur = path.join(cur, part);
    noLink(cur);
  }
  return abs;
}

/** root の下にあること、sns/ より下にリンクが無いことを確かめてからパスを返す */
function inside(root: string, ...parts: string[]): string {
  const p = path.resolve(root, ...parts);
  if (p !== root && !p.startsWith(root + path.sep)) throw new Error(`パスが置き場所の外を指しています: ${parts.join("/")}`);
  return safeSnsPath(p);
}

export function assertDatasetId(id: string): void {
  if (!ID_RE.test(id) || id.includes("..")) throw new Error(`データセット ID に使えない文字があります: ${id}`);
}

export function datasetDir(id: string): string {
  assertDatasetId(id);
  return inside(path.resolve(datasetsRoot()), id);
}

/** コードブックやサブセットなど、英数字・_・- だけの名前 */
export function assertName(kind: string, name: string): void {
  if (!NAME_RE.test(name)) throw new Error(`${kind} に使えない文字があります: ${name}`);
}

export function codingDir(codebook: string): string {
  assertName("コードブック ID", codebook);
  return inside(path.resolve(codingRoot()), codebook);
}

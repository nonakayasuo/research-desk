// コレクション（フォルダ）とタグ（docs/library-design.md §3）。
// papers.json は収集・enrich・候補の仕事が書き直すので、手で付けたものは別のファイル（papers/library.json）に、論文の ID ごとに置く。
// 論文が手元から外れても、ここの記録は残す（同じ論文をまた入れたら元に戻る）

import fs from "node:fs";
import { writeFileAtomic } from "@research-desk/shared";
import { LIBRARY_JSON } from "../paths.js";

export type Collection = { id: string; name: string };
export type Shelf = { collections: string[]; tags: string[] };
export type LibraryItem = Partial<Shelf> & {
  /** 結び付けた手元の PDF の絶対パス（ファイルはコピーしない。store/pdf.ts） */
  pdf?: string;
};
export type LibraryFile = {
  schemaVersion: 1;
  collections: Collection[];
  /** 論文の ID → 入れたコレクション・付けたタグ・結び付けた PDF */
  items: Record<string, LibraryItem>;
  /** 手元の PDF を探すフォルダ（論文の題名から候補を出す。store/pdf.ts） */
  pdfFolder?: string;
};

const EMPTY: LibraryFile = { schemaVersion: 1, collections: [], items: {} };
const NAME_MAX = 60;
const TAG_MAX = 40;

export function loadLibrary(file = LIBRARY_JSON): LibraryFile {
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<LibraryFile>;
    return {
      schemaVersion: 1,
      collections: Array.isArray(j.collections) ? j.collections : [],
      items: j.items && typeof j.items === "object" ? j.items : {},
      ...(typeof j.pdfFolder === "string" && j.pdfFolder ? { pdfFolder: j.pdfFolder } : {}),
    };
  } catch {
    return structuredClone(EMPTY);
  }
}

export function saveLibrary(lib: LibraryFile, file = LIBRARY_JSON): void {
  // 空になった論文の記録は外す
  const items = Object.fromEntries(Object.entries(lib.items).filter(([, s]) => s.collections?.length || s.tags?.length || s.pdf));
  writeFileAtomic(file, `${JSON.stringify({ ...lib, items }, null, 2)}\n`);
}

/** 論文のコレクションとタグ（無いコレクションは外す） */
export function shelfOf(lib: LibraryFile, paperId: string): Shelf {
  const s = lib.items[paperId] ?? {};
  const known = new Set(lib.collections.map((c) => c.id));
  return { collections: (s.collections ?? []).filter((c) => known.has(c)), tags: s.tags ?? [] };
}

const cleanName = (s: string) => s.replace(/\s+/g, " ").trim();

/** タグをそろえる（前後の空白・続く空白・同じもの（大小無視）・長すぎるもの） */
export function cleanTags(tags: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of tags) {
    const c = cleanName(t).slice(0, TAG_MAX);
    if (!c || seen.has(c.toLowerCase())) continue;
    seen.add(c.toLowerCase());
    out.push(c);
  }
  return out;
}

function checkName(lib: LibraryFile, name: string, except?: string): string {
  const n = cleanName(name);
  if (!n) throw new Error("コレクションの名前を書いてください");
  if (n.length > NAME_MAX) throw new Error(`コレクションの名前は ${NAME_MAX} 文字までにしてください`);
  if (lib.collections.some((c) => c.id !== except && c.name.toLowerCase() === n.toLowerCase())) throw new Error(`「${n}」というコレクションはもうあります`);
  return n;
}

export function createCollection(name: string, file = LIBRARY_JSON): Collection {
  const lib = loadLibrary(file);
  const n = checkName(lib, name);
  let id = `c${Date.now().toString(36)}`;
  while (lib.collections.some((c) => c.id === id)) id += "x";
  const c = { id, name: n };
  lib.collections.push(c);
  saveLibrary(lib, file);
  return c;
}

export function renameCollection(id: string, name: string, file = LIBRARY_JSON): Collection {
  const lib = loadLibrary(file);
  const c = lib.collections.find((x) => x.id === id);
  if (!c) throw new Error("そのコレクションはありません");
  c.name = checkName(lib, name, id);
  saveLibrary(lib, file);
  return c;
}

/** コレクションを消す（論文は消さない。入れていた記録だけ外す） */
export function deleteCollection(id: string, file = LIBRARY_JSON): void {
  const lib = loadLibrary(file);
  lib.collections = lib.collections.filter((c) => c.id !== id);
  for (const s of Object.values(lib.items)) if (s.collections) s.collections = s.collections.filter((c) => c !== id);
  saveLibrary(lib, file);
}

/** 論文のコレクション・タグを置き換える（渡したほうだけ） */
export function setShelf(paperId: string, change: Partial<Shelf>, file = LIBRARY_JSON): Shelf {
  const lib = loadLibrary(file);
  const cur = shelfOf(lib, paperId);
  const known = new Set(lib.collections.map((c) => c.id));
  const next: Shelf = {
    collections: change.collections ? [...new Set(change.collections)].filter((c) => known.has(c)) : cur.collections,
    tags: change.tags ? cleanTags(change.tags) : cur.tags,
  };
  lib.items[paperId] = { ...lib.items[paperId], ...next };
  saveLibrary(lib, file);
  return next;
}

/** 何本かの論文に、コレクションとタグを足す（取り込みのとき。今あるものは残す） */
export function addToShelves(entries: { paperId: string; collections?: string[]; tags?: string[] }[], file = LIBRARY_JSON): void {
  if (!entries.some((e) => e.collections?.length || e.tags?.length)) return;
  const lib = loadLibrary(file);
  const known = new Set(lib.collections.map((c) => c.id));
  for (const e of entries) {
    const cur = shelfOf(lib, e.paperId);
    lib.items[e.paperId] = {
      ...lib.items[e.paperId],
      collections: [...new Set([...cur.collections, ...(e.collections ?? []).filter((c) => known.has(c))])],
      tags: cleanTags([...cur.tags, ...(e.tags ?? [])]),
    };
  }
  saveLibrary(lib, file);
}

/** タグの名前を変える（全部の論文で）。同じ名前のタグがあればまとめる */
export function renameTag(from: string, to: string, file = LIBRARY_JSON): number {
  const lib = loadLibrary(file);
  const t = cleanName(to);
  if (!t) throw new Error("タグの名前を書いてください");
  let n = 0;
  for (const s of Object.values(lib.items)) {
    if (!s.tags?.some((x) => x.toLowerCase() === from.toLowerCase())) continue;
    s.tags = cleanTags(s.tags.map((x) => (x.toLowerCase() === from.toLowerCase() ? t : x)));
    n++;
  }
  saveLibrary(lib, file);
  return n;
}

/** タグを全部の論文から外す */
export function deleteTag(tag: string, file = LIBRARY_JSON): number {
  const lib = loadLibrary(file);
  let n = 0;
  for (const s of Object.values(lib.items)) {
    if (!s.tags?.some((x) => x.toLowerCase() === tag.toLowerCase())) continue;
    s.tags = s.tags.filter((x) => x.toLowerCase() !== tag.toLowerCase());
    n++;
  }
  saveLibrary(lib, file);
  return n;
}

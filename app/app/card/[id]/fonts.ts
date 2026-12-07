import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const CACHE_DIR = path.join(process.cwd(), ".next", "cache", "og-fonts");
const FAMILY = "Noto Sans JP";

export type CardFont = { name: string; data: ArrayBuffer; weight: 400 | 700; style: "normal" };

/**
 * next/og（satori）は日本語の字形を持たないので、カードに使う文字だけを含む Noto Sans JP を Google Fonts から取る。
 * text= で文字を絞ると数KBで済む。同じ文字の組み合わせはディスクに残し、2回目以降はオフラインでも描ける。
 */
export async function loadCardFonts(text: string): Promise<CardFont[]> {
  const chars = [...new Set(text)].sort().join("");
  return Promise.all(
    ([400, 700] as const).map(async (weight) => ({
      name: FAMILY,
      weight,
      style: "normal" as const,
      data: await fetchSubset(chars, weight),
    })),
  );
}

async function fetchSubset(chars: string, weight: 400 | 700): Promise<ArrayBuffer> {
  const key = createHash("sha1").update(`${weight}:${chars}`).digest("hex");
  const file = path.join(CACHE_DIR, `${key}.ttf`);
  if (fs.existsSync(file)) return Uint8Array.from(fs.readFileSync(file)).buffer;

  const cssUrl = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(FAMILY)}:wght@${weight}&text=${encodeURIComponent(chars)}`;
  const css = await (await fetch(cssUrl)).text();
  const src = css.match(/src: url\((.+?)\) format\('(?:opentype|truetype)'\)/)?.[1];
  if (!src) throw new Error("Google Fonts から字形を取得できませんでした");

  const res = await fetch(src);
  if (!res.ok) throw new Error(`字形のダウンロードに失敗しました（HTTP ${res.status}）`);
  const data = await res.arrayBuffer();
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(file, Buffer.from(data));
  return data;
}

// 収集元への問い合わせの共通。混んでいる（429・503）ときは少し待って何度かやり直す

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchWithRetry(url: string, init: RequestInit = {}, opts: { tries?: number; waitMs?: number; label?: string } = {}): Promise<Response> {
  const tries = opts.tries ?? 4;
  let wait = opts.waitMs ?? 2000;
  let last: Response | null = null;
  for (let i = 0; i < tries; i++) {
    const res = await fetch(url, { ...init, headers: { "User-Agent": "research-desk (https://github.com/nonakayasuo/research-desk)", ...(init.headers ?? {}) } });
    if (res.status !== 429 && res.status !== 503) return res;
    last = res;
    // Retry-After（秒）があれば従う
    const ra = Number(res.headers.get("retry-after"));
    await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 60000) : wait);
    wait *= 2;
  }
  throw new Error(`${opts.label ?? "収集元"}が混んでいて応えませんでした（${last?.status}）。時間をおいてやり直してください`);
}

/** 収集元の要旨などに入っている HTML・JATS のタグと文字参照を外す */
export function stripMarkup(s: string | null | undefined): string | null {
  if (!s) return null;
  const t = s
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  return t || null;
}

/** 論文の ID。DOI があれば OpenAlex の収集と同じ形にそろえる（同じ論文が別の ID にならないように） */
export function paperIdFor(doi: string | null, fallback: string): string {
  return doi ? `doi-${doi.replace(/[^a-z0-9]/gi, "-")}` : fallback;
}

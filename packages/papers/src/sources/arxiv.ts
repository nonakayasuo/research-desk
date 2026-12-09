import { doiKey, slugify } from "../filter/relevance.js";
import { normalizePaper, type Paper } from "../types.js";

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block: string, tag: string): string | null {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]) : null;
}

function extractAllTags(block: string, tag: string): string[] {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "gi");
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) out.push(decodeXmlEntities(m[1]));
  return out;
}

function parseArxivEntries(xml: string): string[] {
  const entries = xml.split("<entry>").slice(1);
  return entries.map((e) => "<entry>" + e);
}

export async function fetchArxiv(
  keyword: string,
  category: string,
  opts: { maxResults: number; categories?: string[] },
): Promise<Paper[]> {
  // 分野は papers.yaml の sources.arxiv.categories。無ければ全分野から探す
  const cats = opts.categories?.length ? `(${opts.categories.map((c) => `cat:${c}`).join(" OR ")}) AND ` : "";
  const searchQuery = `${cats}all:${keyword.split(" ").join("+")}`;
  const params = new URLSearchParams({
    search_query: searchQuery,
    sortBy: "submittedDate",
    sortOrder: "descending",
    max_results: String(opts.maxResults),
  });

  const url = `http://export.arxiv.org/api/query?${params}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`arXiv error ${res.status}: ${keyword}`);

  return parseArxivFeed(await res.text(), category);
}

/** arXiv ID（版の番号なし）で引く。見つからない ID は返さない（文献庫への取り込み） */
export async function fetchArxivByIds(ids: string[], category: string): Promise<Paper[]> {
  if (!ids.length) return [];
  const params = new URLSearchParams({ id_list: ids.join(","), max_results: String(ids.length) });
  const res = await fetch(`https://export.arxiv.org/api/query?${params}`);
  if (!res.ok) throw new Error(`arXiv error ${res.status}`);
  // 見つからない ID は題名が「Error」の記録で返ってくる
  return parseArxivFeed(await res.text(), category).filter((p) => p.title !== "Error" && p.url);
}

/** arXiv の API の Atom を論文にする */
export function parseArxivFeed(xml: string, category: string): Paper[] {
  const now = new Date().toISOString();
  const papers: Paper[] = [];

  for (const block of parseArxivEntries(xml)) {
    const title = extractTag(block, "title");
    if (!title) continue;

    const idUrl = extractTag(block, "id");
    const url = idUrl ?? "";
    const arxivId = url.split("/abs/")[1]?.replace(/v\d+$/, "") ?? slugify(title);
    const abstract = extractTag(block, "summary");
    const published = extractTag(block, "published");
    const year = published ? Number(published.slice(0, 4)) : null;
    const authors = extractAllTags(block, "name").join(", ") || null;

    papers.push(
      normalizePaper({
        id: `arxiv-${arxivId}`,
        category,
        year: Number.isFinite(year) ? year : null,
        title,
        authors,
        url,
        doi: doiKey(extractTag(block, "arxiv:doi") ?? extractTag(block, "doi")),
        abstract,
        source: "arxiv",
        status: "new",
        collectedAt: now,
        memo: null,
        extra: [],
        venue: "arXiv",
      }),
    );
  }

  return papers;
}

// PubMed（医学・生命科学）から論文を集める。NCBI の E-utilities（esearch で探し、efetch で書誌と要旨を取る）。
// 鍵は要らない（鍵が無いと 1 秒に 3 回まで。NCBI_API_KEY を .env に書けば 10 回まで）。
// 検索語は PubMed の書き方（MeSH・[tiab] など）も使える。https://pubmed.ncbi.nlm.nih.gov/help/

import { doiKey } from "../filter/relevance.js";
import { formatAuthorList } from "../import/library.js";
import { normalizePaper, type Paper } from "../types.js";
import { fetchWithRetry, paperIdFor, stripMarkup } from "./http.js";

const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";

function common(mailto: string): Record<string, string> {
  const p: Record<string, string> = { tool: "research-desk" };
  if (mailto) p.email = mailto;
  const key = process.env.NCBI_API_KEY;
  if (key) p.api_key = key;
  return p;
}

export async function fetchPubmed(
  query: string,
  category: string,
  opts: { maxResults: number; fromDate: string; mailto: string },
): Promise<Paper[]> {
  const search = new URLSearchParams({
    ...common(opts.mailto),
    db: "pubmed",
    term: query,
    retmax: String(opts.maxResults),
    retmode: "json",
    sort: "relevance",
    datetype: "pdat",
    mindate: opts.fromDate.replace(/-/g, "/"),
    maxdate: "3000",
  });
  const res = await fetchWithRetry(`${EUTILS}/esearch.fcgi?${search}`, {}, { label: "PubMed" });
  if (!res.ok) throw new Error(`PubMed の検索に失敗しました（${res.status}）`);
  const ids = ((await res.json()) as { esearchresult?: { idlist?: string[] } }).esearchresult?.idlist ?? [];
  if (!ids.length) return [];
  // 鍵が無いときの上限（1 秒に 3 回）を超えないように
  await new Promise((r) => setTimeout(r, 400));
  const fetchParams = new URLSearchParams({ ...common(opts.mailto), db: "pubmed", id: ids.join(","), retmode: "xml" });
  const xml = await fetchWithRetry(`${EUTILS}/efetch.fcgi?${fetchParams}`, {}, { label: "PubMed" });
  if (!xml.ok) throw new Error(`PubMed の書誌の取得に失敗しました（${xml.status}）`);
  return parsePubmedXml(await xml.text(), category);
}

const tag = (block: string, name: string): string | null => {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1] : null;
};
const tags = (block: string, name: string): string[] =>
  [...block.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "gi"))].map((m) => m[1]);

/** efetch の XML（PubmedArticleSet）を論文にする */
export function parsePubmedXml(xml: string, category: string, now = new Date().toISOString()): Paper[] {
  const out: Paper[] = [];
  for (const block of tags(xml, "PubmedArticle")) {
    const title = stripMarkup(tag(block, "ArticleTitle"))?.replace(/\.$/, "");
    if (!title) continue;
    const pmid = stripMarkup(tag(block, "PMID"));
    // 要旨は段落（背景・方法・結果…）に分かれていることがある
    const parts = [...(tag(block, "Abstract") ?? "").matchAll(/<AbstractText([^>]*)>([\s\S]*?)<\/AbstractText>/gi)].map((m) => ({
      label: m[1].match(/Label="([^"]+)"/)?.[1] ?? null,
      text: stripMarkup(m[2]) ?? "",
    }));
    const abs = parts
      .filter((x) => x.text)
      .map((x) => (x.label && parts.length > 1 ? `${x.label}: ${x.text}` : x.text))
      .join("\n");
    const authors = tags(tag(block, "AuthorList") ?? "", "Author").map((a) => {
      const collective = stripMarkup(tag(a, "CollectiveName"));
      if (collective) return collective;
      return [stripMarkup(tag(a, "ForeName")), stripMarkup(tag(a, "LastName"))].filter(Boolean).join(" ");
    });
    const pubDate = tag(block, "PubDate") ?? "";
    const year = Number(tag(pubDate, "Year") ?? tag(pubDate, "MedlineDate")?.slice(0, 4) ?? NaN);
    const doiRaw =
      block.match(/<ArticleId IdType="doi">([^<]+)<\/ArticleId>/)?.[1] ?? block.match(/<ELocationID EIdType="doi"[^>]*>([^<]+)<\/ELocationID>/)?.[1] ?? null;
    const doi = doiRaw ? doiKey(doiRaw) : null;
    const pmc = block.match(/<ArticleId IdType="pmc">([^<]+)<\/ArticleId>/)?.[1] ?? null;
    out.push(
      normalizePaper({
        id: paperIdFor(doi, `pmid-${pmid ?? title.slice(0, 40)}`),
        category,
        year: Number.isFinite(year) ? year : null,
        title,
        authors: formatAuthorList(authors),
        url: pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : doi ? `https://doi.org/${doi}` : "",
        doi,
        abstract: abs || null,
        source: "pubmed",
        status: "new",
        collectedAt: now,
        memo: null,
        extra: pmc ? [{ label: "PubMed Central", url: `https://pmc.ncbi.nlm.nih.gov/articles/${pmc}/` }] : [],
        venue: stripMarkup(tag(tag(block, "Journal") ?? "", "Title")),
        oaUrl: pmc ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmc}/` : null,
      }),
    );
  }
  return out;
}

export type ArxivIdInfo = {
  id: string;
  year: number;
  month: number;
};

/** Parse arXiv ID from paper id (arxiv-2604.13047) or URL. */
export function parseArxivId(paperId: string, url?: string | null): ArxivIdInfo | null {
  let raw = paperId.startsWith("arxiv-") ? paperId.slice(6) : null;
  if (!raw && url) {
    const m = url.match(/arxiv\.org\/abs\/(\d{4}\.\d+)/i);
    raw = m?.[1] ?? null;
  }
  if (!raw) return null;

  const m = raw.match(/^(\d{2})(\d{2})\.\d+/);
  if (!m) return null;

  const yy = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(yy) || !Number.isFinite(mm) || mm < 1 || mm > 12) return null;

  const year = yy >= 90 ? 1900 + yy : 2000 + yy;
  return { id: raw, year, month: mm };
}

export function arxivYearMatches(
  paperId: string,
  openAlexYear: number | null | undefined,
  url: string | null | undefined,
  tolerance: number,
): boolean {
  if (openAlexYear == null) return true;
  const info = parseArxivId(paperId, url);
  if (!info) return true;
  return Math.abs(info.year - openAlexYear) <= tolerance;
}

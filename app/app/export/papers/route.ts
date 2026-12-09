import { papersToExport, toBibtex, toRis } from "@research-desk/papers/export/citations";
import { PAPERS_JSON } from "@research-desk/papers/paths";
import { loadPapersFile } from "@research-desk/papers/store/merge";
import { loadCategoryInfo } from "../../categories";
import { download, scopeOf, stamp } from "../download";

export const dynamic = "force-dynamic";

/** 論文を RIS（既定）か BibTeX で。?format=bibtex・?scope=all（既定は採用と読了） */
export function GET(req: Request): Response {
  const bibtex = new URL(req.url).searchParams.get("format") === "bibtex";
  const scope = scopeOf(req);
  const papers = papersToExport(loadPapersFile(PAPERS_JSON).papers, scope);
  const { labels } = loadCategoryInfo();
  const label = (id: string) => labels[id] ?? id;
  const name = `research-desk-papers-${scope}-${stamp()}`;
  return bibtex
    ? download(toBibtex(papers, label), `${name}.bib`, "application/x-bibtex; charset=utf-8")
    : download(toRis(papers, label), `${name}.ris`, "application/x-research-info-systems; charset=utf-8");
}

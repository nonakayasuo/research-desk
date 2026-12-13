import { papersToExport, toBibtex, toRis } from "@research-desk/papers/export/citations";
import { PAPERS_JSON } from "@research-desk/papers/paths";
import { loadLibrary, shelfOf } from "@research-desk/papers/store/collections";
import { loadPapersFile } from "@research-desk/papers/store/merge";
import { pdfOf } from "@research-desk/papers/store/pdf";
import { loadCategoryInfo } from "../../categories";
import { download, scopeOf, stamp } from "../download";

export const dynamic = "force-dynamic";

/**
 * 論文を RIS（既定）か BibTeX で。?format=bibtex・?scope=all（既定は採用と読了）。
 * ?collection=<ID> でそのコレクションの論文だけにする。付けたタグはキーワードに、結び付けた PDF は RIS の L1・BibTeX の file に入る
 */
export function GET(req: Request): Response {
  const params = new URL(req.url).searchParams;
  const bibtex = params.get("format") === "bibtex";
  const scope = scopeOf(req);
  const lib = loadLibrary();
  const collection = lib.collections.find((c) => c.id === params.get("collection")) ?? null;
  let papers = papersToExport(loadPapersFile(PAPERS_JSON).papers, scope);
  if (collection) papers = papers.filter((p) => shelfOf(lib, p.id).collections.includes(collection.id));
  const { labels } = loadCategoryInfo();
  const label = (id: string) => labels[id] ?? id;
  const tags = (id: string) => shelfOf(lib, id).tags;
  const pdf = (id: string) => pdfOf(lib, id);
  // コレクションの名前はファイル名に入れる（英数字以外は filename* の側に残る）
  const name = `research-desk-papers-${collection ? collection.name : scope}-${stamp()}`;
  return bibtex
    ? download(toBibtex(papers, label, tags, pdf), `${name}.bib`, "application/x-bibtex; charset=utf-8")
    : download(toRis(papers, label, tags, pdf), `${name}.ris`, "application/x-research-info-systems; charset=utf-8");
}

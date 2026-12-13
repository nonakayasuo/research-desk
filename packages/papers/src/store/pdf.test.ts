import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LIBRARY_JSON } from "../paths.js";
import { normalizePaper } from "../types.js";
import { loadLibrary, setShelf, shelfOf } from "./collections.js";
import { checkPdfFile, expandPath, linkPdfs, listPdfFiles, openAccessPdf, pdfOf, rankPdfCandidates, setPdf, setPdfFolder, suggestPdfs } from "./pdf.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-pdf-"));
const file = (rel: string) => {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, "%PDF-1.4\n");
  return p;
};

describe("手元の PDF", () => {
  beforeEach(() => fs.rmSync(LIBRARY_JSON, { force: true }));

  test("場所の書き方をそろえる（引用符・file://・~）", () => {
    expect(expandPath(' "/a/b c.pdf" ')).toBe("/a/b c.pdf");
    expect(expandPath("file:///Users/x/%E8%AB%96%E6%96%87.pdf")).toBe("/Users/x/論文.pdf");
    expect(expandPath("file:///C:/Users/x/a.pdf")).toBe("C:/Users/x/a.pdf");
    expect(expandPath("~/p.pdf", "/home/me")).toBe(path.join("/home/me", "p.pdf"));
  });

  test("絶対パス・.pdf・あるファイルだけ受け付ける", () => {
    const p = file("ok.pdf");
    expect(checkPdfFile(p)).toBe(path.resolve(p));
    expect(() => checkPdfFile("")).toThrow("書いてください");
    expect(() => checkPdfFile("rel/x.pdf")).toThrow("絶対パス");
    expect(() => checkPdfFile(file("note.txt"))).toThrow(".pdf");
    expect(() => checkPdfFile(path.join(dir, "none.pdf"))).toThrow("見つかりません");
  });

  test("結び付ける・外す。コレクションとタグは残し、タグを変えても PDF は残る", () => {
    const p = file("a.pdf");
    setShelf("p1", { tags: ["x"] });
    expect(setPdf("p1", p)).toBe(path.resolve(p));
    expect(pdfOf(loadLibrary(), "p1")).toBe(path.resolve(p));
    expect(shelfOf(loadLibrary(), "p1").tags).toEqual(["x"]);
    setShelf("p1", { tags: [] });
    expect(pdfOf(loadLibrary(), "p1")).toBe(path.resolve(p));
    expect(setPdf("p1", null)).toBeNull();
    expect(loadLibrary().items.p1).toBeUndefined();
  });

  test("取り込みのときは、ファイルがあって、まだ PDF が無い論文にだけ付ける", () => {
    const a = file("i/a.pdf");
    const b = file("i/b.pdf");
    setPdf("p2", b);
    expect(linkPdfs([{ paperId: "p1", pdf: a }, { paperId: "p2", pdf: a }, { paperId: "p3", pdf: path.join(dir, "gone.pdf") }, { paperId: "p4", pdf: null }])).toBe(1);
    const lib = loadLibrary();
    expect(pdfOf(lib, "p1")).toBe(path.resolve(a));
    expect(pdfOf(lib, "p2")).toBe(path.resolve(b));
    expect(pdfOf(lib, "p3")).toBeNull();
  });

  test("探すフォルダを決めると、題名・著者・年の合う PDF を並べる（隠しフォルダは見ない）", () => {
    const root = path.join(dir, "zotero");
    file("zotero/storage/AB12CD/Lewandowsky et al. - 2017 - Beyond Misinformation Understanding and Coping with the Post-Truth Era.pdf");
    file("zotero/storage/EF34GH/Cook - 2017 - Neutralizing misinformation through inoculation.pdf");
    file("zotero/.trash/Beyond Misinformation Understanding Coping Post-Truth.pdf");
    file("zotero/other.pdf");
    expect(() => setPdfFolder(path.join(dir, "nope"))).toThrow("見つかりません");
    expect(setPdfFolder(root)).toBe(path.resolve(root));
    expect(listPdfFiles(root)).toHaveLength(3);
    const p = { title: "Beyond Misinformation: Understanding and Coping with the “Post-Truth” Era", authors: "Stephan Lewandowsky, Ullrich K. H. Ecker 他", year: 2017 };
    const { folder, candidates } = suggestPdfs(p);
    expect(folder).toBe(path.resolve(root));
    expect(candidates.map((c) => c.name)).toEqual(["Lewandowsky et al. - 2017 - Beyond Misinformation Understanding and Coping with the Post-Truth Era.pdf"]);
    expect(rankPdfCandidates(["/x/Totally different.pdf"], p)).toEqual([]);
    expect(setPdfFolder(null)).toBeNull();
    expect(suggestPdfs(p)).toEqual({ folder: null, candidates: [] });
  });
});

describe("オープンアクセスの版", () => {
  const base = { category: "main", title: "T", source: "openalex" as const };
  test("OpenAlex の場所、無ければ arXiv の PDF（ID・URL・arXiv の DOI から）", () => {
    expect(openAccessPdf(normalizePaper({ ...base, id: "doi-x", url: "https://doi.org/x", oaUrl: "https://oa.example/x.pdf" }))).toBe("https://oa.example/x.pdf");
    expect(openAccessPdf(normalizePaper({ ...base, id: "arxiv-2401.01234", url: "https://arxiv.org/abs/2401.01234" }))).toBe("https://arxiv.org/pdf/2401.01234");
    expect(openAccessPdf(normalizePaper({ ...base, id: "doi-10-48550", url: "https://doi.org/x", doi: "10.48550/arxiv.2301.00001" }))).toBe("https://arxiv.org/pdf/2301.00001");
    expect(openAccessPdf(normalizePaper({ ...base, id: "doi-y", url: "https://doi.org/y", doi: "10.1/y" }))).toBeNull();
  });
});

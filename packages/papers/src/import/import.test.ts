import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bibFile, toBibtex, toRis } from "../export/citations.js";
import { expandPath } from "../store/pdf.js";
import { LIBRARY_JSON, PAPERS_JSON, PAPERS_MANUAL_JSON } from "../paths.js";
import { createCollection, loadLibrary, shelfOf } from "../store/collections.js";
import { loadPapersFile, savePapersFile } from "../store/merge.js";
import { normalizePaper, type Paper } from "../types.js";
import { addToLibrary, importToLibrary, recordToPaper } from "./library.js";
import { bibFilePdf, cleanArxivId, cleanDoi, displayName, latexToText, parseBibtex, parseIdentifiers, parseRis } from "./parse.js";

describe("DOI・arXiv ID を読む", () => {
  test("URL・前置き・版の番号・末尾の句読点を外す", () => {
    expect(cleanDoi("https://doi.org/10.1038/S41562-020-0889-7.")).toBe("10.1038/s41562-020-0889-7");
    expect(cleanDoi("doi: 10.1126/science.aap9559")).toBe("10.1126/science.aap9559");
    expect(cleanArxivId("https://arxiv.org/abs/2301.01234v3")).toBe("2301.01234");
    expect(cleanArxivId("https://arxiv.org/pdf/2301.01234v1.pdf")).toBe("2301.01234");
    expect(cleanArxivId("arXiv:hep-th/9901001v2")).toBe("hep-th/9901001");
    expect(cleanArxivId("10.1126/science.aap9559")).toBeNull();
  });

  test("1 行に 1 つ。arXiv の DOI は arXiv ID に、同じものは 1 つに、読めない行は分けて返す", () => {
    const r = parseIdentifiers("10.1126/science.aap9559\n\n2301.01234\nhttps://doi.org/10.48550/arXiv.2301.01234\nhello world\n https://doi.org/10.1126/SCIENCE.AAP9559 ");
    expect(r.ids).toEqual([
      { kind: "doi", id: "10.1126/science.aap9559" },
      { kind: "arxiv", id: "2301.01234" },
    ]);
    expect(r.unknown).toEqual(["hello world"]);
  });
});

describe("RIS", () => {
  const ris = [
    "TY  - JOUR",
    "TI  - Fictional Paper on",
    "  Long Titles",
    "AU  - Doe, Jane",
    "AU  - Roe, Richard",
    "PY  - 2021///",
    "JO  - Journal of Examples",
    "DO  - https://doi.org/10.1234/EX.1",
    "AB  - An abstract.",
    "KW  - alpha",
    "KW  - beta",
    "N1  - my note",
    "ER  - ",
    "",
    "TY  - UNPB",
    "AU  - Nobody, A.",
    "ER  - ",
    "TY  - UNPB",
    "T1  - A Preprint",
    "UR  - https://arxiv.org/abs/2401.00001v2",
    "ER  - ",
  ].join("\r\n");

  test("欄を読み、題名の無い記録は外す。折り返した行はつなぐ", () => {
    const r = parseRis(`﻿${ris}`);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ title: "Fictional Paper on Long Titles", authors: ["Jane Doe", "Richard Roe"], year: 2021, doi: "10.1234/ex.1", venue: "Journal of Examples", abstract: "An abstract.", note: "my note", keywords: ["alpha", "beta"] });
    expect(r[1]).toMatchObject({ title: "A Preprint", arxivId: "2401.00001", year: null });
  });
});

describe("BibTeX", () => {
  test("{}・\"\"・数字・# のつなぎ・入れ子の括弧・LaTeX のアクセントを読み、@string などは飛ばす", () => {
    const bib = String.raw`
@string{jx = "Journal of Examples"}
@comment{ignore me}
@Article{doe2021,
  title = {The {Bayesian} Brain: M{\"u}ller's \& Others' Views},
  author = {Doe, Jane and M\"{u}ller, Hans and others},
  year = 2021,
  journal = "Journal of " # "Examples",
  doi = {10.1234/EX.2},
  keywords = {alpha; beta},
}
@misc(preprint2024,
  title = "A Preprint",
  eprint = {2401.00002},
  archivePrefix = {arXiv},
  note = {see {also} this}
)
@inproceedings{notitle, author = {X, Y}}
`;
    const r = parseBibtex(bib);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ title: "The Bayesian Brain: Müller's & Others' Views", authors: ["Jane Doe", "Hans Müller"], year: 2021, venue: "Journal of Examples", doi: "10.1234/ex.2", keywords: ["alpha", "beta"] });
    expect(r[1]).toMatchObject({ title: "A Preprint", arxivId: "2401.00002", note: "see also this", moreAuthors: false });
    expect(r[0].moreAuthors).toBe(true);
    // arXiv ID だけのものには arXiv の DOI を付け、著者が書き切られていなければ「他」
    expect(recordToPaper({ ...r[0], arxivId: "2401.00003", doi: null }, "main", "2026-01-01")).toMatchObject({ id: "arxiv-2401.00003", doi: "10.48550/arxiv.2401.00003", url: "https://arxiv.org/abs/2401.00003", authors: "Jane Doe, Hans Müller 他" });
  });

  test("名前と LaTeX の書き方", () => {
    expect(displayName("van der Berg, Anna")).toBe("Anna van der Berg");
    expect(displayName("Jane Doe")).toBe("Jane Doe");
    expect(latexToText(String.raw`pages 1--2, \'{e}t\'e~ok`)).toBe("pages 1–2, été ok");
  });
});

describe("このアプリの書き出しを読み戻す", () => {
  const p = normalizePaper({
    id: "doi-10-1234-ex-3",
    category: "main",
    year: 2020,
    title: "Round Trip: A Test",
    authors: "Jane Doe, Hans Müller",
    url: "https://doi.org/10.1234/ex.3",
    doi: "10.1234/ex.3",
    abstract: "Abs.",
    source: "openalex",
    status: "queued",
    memo: "remember",
    extra: [],
    venue: "Journal of Examples",
  });
  test("RIS と BibTeX のどちらでも、題名・著者・年・DOI・掲載誌・メモが戻る", () => {
    for (const r of [parseRis(toRis([p]))[0], parseBibtex(toBibtex([p]))[0]]) {
      expect(r).toMatchObject({ title: "Round Trip: A Test", authors: ["Jane Doe", "Hans Müller"], year: 2020, doi: "10.1234/ex.3", venue: "Journal of Examples" });
      expect(r.note).toContain("remember");
    }
  });
});

describe("文献庫に入れる", () => {
  const now = "2026-12-09T00:00:00.000Z";
  const existing = (over: Partial<Paper>): Paper => normalizePaper({ id: "x", category: "main", year: 2020, title: "T", authors: null, url: "", doi: null, abstract: null, source: "openalex", status: "new", collectedAt: now, memo: null, extra: [], ...over });

  beforeEach(() => {
    fs.rmSync(PAPERS_MANUAL_JSON, { force: true });
    savePapersFile(PAPERS_JSON, [
      existing({ id: "a", title: "Already New", doi: "10.1/a" }),
      existing({ id: "b", title: "Already Queued", status: "queued" }),
      existing({ id: "c", title: "Was Rejected", status: "rejected" }),
    ]);
  });

  test("新しいものは手で足した論文として「採用」に、手元の未処理・却下は「採用」に移し、採用済みはそのまま", () => {
    const rec = (title: string, doi: string | null = null) => recordToPaper({ title, authors: ["A B", "C D", "E F", "G H"], moreAuthors: false, year: 2024, doi, arxivId: null, url: null, abstract: null, venue: null, note: null, keywords: [], pdf: null }, "main", now);
    const r = addToLibrary([rec("Brand New"), rec("other title", "10.1/A"), rec("already queued"), rec("Was Rejected")], now);
    expect(r.added.map((p) => p.title)).toEqual(["Brand New"]);
    expect(r.moved.map((p) => p.id)).toEqual(["a", "c"]);
    expect(r.already.map((p) => p.id)).toEqual(["b"]);

    const papers = loadPapersFile(PAPERS_JSON).papers;
    expect(papers.find((p) => p.title === "Brand New")).toMatchObject({ source: "manual", status: "queued", authors: "A B, C D, E F 他", url: "" });
    expect(papers.filter((p) => p.status === "queued").map((p) => p.id).sort()).toEqual(["a", "b", "c", "import-brand-new"]);
    // 次の収集で消えないよう、手で足した論文のファイルにも書く（被引用数などの欄は書かない）
    const manual = loadPapersFile(PAPERS_MANUAL_JSON).papers;
    expect(manual.map((p) => p.id)).toEqual(["import-brand-new"]);
    expect(Object.keys(manual[0])).not.toContain("citedByCount");
  });

  test("何も変わらなければ書かない", () => {
    const before = fs.readFileSync(PAPERS_JSON, "utf8");
    const r = addToLibrary([existing({ id: "zz", title: "already queued" })], now);
    expect(r.already).toHaveLength(1);
    expect(fs.readFileSync(PAPERS_JSON, "utf8")).toBe(before);
    expect(fs.existsSync(PAPERS_MANUAL_JSON)).toBe(false);
  });
});

describe("取り込みのコレクションとタグ", () => {
  beforeEach(() => {
    fs.rmSync(PAPERS_MANUAL_JSON, { force: true });
    fs.rmSync(LIBRARY_JSON, { force: true });
    savePapersFile(PAPERS_JSON, [
      normalizePaper({ id: "old", category: "main", year: 2020, title: "Old One", authors: null, url: "", doi: "10.1/old", abstract: null, source: "openalex", status: "queued", extra: [] }),
    ]);
  });

  test("キーワードはタグに（分類の名前は外す）、選んだコレクションに入れる。手元にあった論文は手元の ID に付ける", async () => {
    const c = createCollection("Thesis");
    const ris = ["TY  - JOUR", "TI  - New One", "KW  - メイン", "KW  - networks", "ER  - ", "TY  - JOUR", "TI  - Old One", "DO  - 10.1/OLD", "KW  - classic", "ER  - "].join("\n");
    const r = await importToLibrary({ files: [{ name: "x.ris", text: ris }], category: "main", mailto: "", collection: c.id, skipTags: ["メイン", "Main"] });
    expect(r.ok).toBe(true);
    const lib = loadLibrary();
    expect(shelfOf(lib, "import-new-one")).toEqual({ collections: [c.id], tags: ["networks"] });
    expect(shelfOf(lib, "old")).toEqual({ collections: [c.id], tags: ["classic"] });
  });
});

describe("書き出しのタグ", () => {
  test("RIS の KW・BibTeX の keywords に、分類の名前のあとに並ぶ。読み戻すとキーワードに戻る", () => {
    const p = normalizePaper({ id: "t1", category: "main", year: 2021, title: "Tagged", authors: "A B", url: "", doi: null, abstract: null, source: "manual", status: "queued", extra: [] });
    const tags = () => ["networks", "a, b"];
    expect(parseRis(toRis([p], () => "メイン", tags))[0].keywords).toEqual(["メイン", "networks", "a, b"]);
    expect(parseBibtex(toBibtex([p], () => "メイン", tags))[0].keywords).toEqual(["メイン", "networks", "a b"]);
  });
});

describe("手元の PDF の場所", () => {
  test("RIS の L1 の手元のファイルは PDF に、web の場所だけをリンクにする", () => {
    const [r] = parseRis("TY  - JOUR\nTI  - With File\nUR  - https://example.org/a\nL1  - file:///Users/me/Zotero/storage/AB/a.pdf\nER  - \n");
    expect(r.url).toBe("https://example.org/a");
    expect(r.pdf).toBe("file:///Users/me/Zotero/storage/AB/a.pdf");
    const [s] = parseRis("TY  - JOUR\nTI  - Only File\nL1  - /Users/me/b.pdf\nL2  - internal-pdf://123/c.pdf\nER  - \n");
    expect(s.url).toBeNull();
    expect(s.pdf).toBe("/Users/me/b.pdf");
  });

  test("BibTeX の file（Zotero・Better BibTeX の Windows の書き方・JabRef）", () => {
    expect(bibFilePdf("Snapshot:/Users/me/s.html:text/html;Full Text PDF:/Users/me/Zotero/storage/AB/a b.pdf:application/pdf")).toBe("/Users/me/Zotero/storage/AB/a b.pdf");
    expect(bibFilePdf("Full Text:C\\:\\\\Users\\\\me\\\\a.pdf:application/pdf")).toBe("C:\\Users\\me\\a.pdf");
    expect(bibFilePdf("Full Text:C:\\Users\\me\\a.pdf:application/pdf")).toBe("C:\\Users\\me\\a.pdf");
    expect(bibFilePdf(":/home/me/x.pdf:PDF")).toBe("/home/me/x.pdf");
    expect(bibFilePdf("Snapshot:/Users/me/s.html:text/html")).toBeNull();
    const [r] = parseBibtex("@article{k, title={T}, file={Full Text PDF:/Users/me/t.pdf:application/pdf}}");
    expect(r.pdf).toBe("/Users/me/t.pdf");
  });
});

describe("PDF の書き出しと読み戻し", () => {
  test("RIS の L1（file://）・BibTeX の file に書き、読み戻すと同じ場所になる", () => {
    const pdf = path.join(os.tmpdir(), "dir; x", "a b:c.pdf");
    const p = normalizePaper({ id: "p1", category: "main", title: "With PDF", url: "https://example.org/p1", source: "manual" });
    const [ris] = parseRis(toRis([p], undefined, undefined, () => pdf));
    expect(path.resolve(expandPath(ris.pdf!))).toBe(path.resolve(pdf));
    const [bib] = parseBibtex(toBibtex([p], undefined, undefined, () => pdf));
    expect(bib.pdf).toBe(pdf);
    expect(bibFile("/x/{bad}.pdf")).toBeNull();
    expect(toRis([p])).not.toContain("L1  -");
  });
});

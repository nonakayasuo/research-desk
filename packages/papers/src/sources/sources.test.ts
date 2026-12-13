import { describe, expect, test } from "bun:test";
import { hasPaperQueries } from "../config.js";
import { mapCrossrefWork } from "./crossref.js";
import { stripMarkup } from "./http.js";
import { parsePubmedXml } from "./pubmed.js";
import { mapS2Paper } from "./semanticscholar.js";

const now = "2026-12-13T00:00:00.000Z";

describe("PubMed", () => {
  const xml = `<?xml version="1.0" ?><PubmedArticleSet>
<PubmedArticle><MedlineCitation><PMID Version="1">111</PMID><Article><Journal><Title>The Lancet</Title><JournalIssue><PubDate><Year>2024</Year><Month>Sep</Month></PubDate></JournalIssue></Journal>
<ArticleTitle>Screening for <i>early</i> cancer.</ArticleTitle><ELocationID EIdType="doi" ValidYN="Y">10.1016/S0140-6736(24)00001-X</ELocationID>
<Abstract><AbstractText Label="BACKGROUND">Why &amp; how.</AbstractText><AbstractText Label="RESULTS">It works.</AbstractText></Abstract>
<AuthorList><Author><LastName>Tanaka</LastName><ForeName>Hana</ForeName></Author><Author><CollectiveName>The Study Group</CollectiveName></Author></AuthorList></Article></MedlineCitation>
<PubmedData><ArticleIdList><ArticleId IdType="pubmed">111</ArticleId><ArticleId IdType="pmc">PMC999</ArticleId></ArticleIdList></PubmedData></PubmedArticle>
<PubmedArticle><MedlineCitation><PMID Version="1">222</PMID><Article><Journal><Title>J</Title><JournalIssue><PubDate><MedlineDate>2021 Jan-Feb</MedlineDate></PubDate></JournalIssue></Journal>
<ArticleTitle>No DOI here</ArticleTitle><Abstract><AbstractText>Plain.</AbstractText></Abstract></Article></MedlineCitation></PubmedArticle>
</PubmedArticleSet>`;
  test("題名・要旨（段落の見出し付き）・著者・年・DOI・掲載誌・PMC を読む。DOI が無ければ PMID の ID", () => {
    const [a, b] = parsePubmedXml(xml, "main", now);
    expect(a).toMatchObject({
      id: "doi-10-1016-s0140-6736-24-00001-x",
      title: "Screening for early cancer",
      abstract: "BACKGROUND: Why & how.\nRESULTS: It works.",
      authors: "Hana Tanaka, The Study Group",
      year: 2024,
      doi: "10.1016/s0140-6736(24)00001-x",
      venue: "The Lancet",
      url: "https://pubmed.ncbi.nlm.nih.gov/111/",
      source: "pubmed",
      oaUrl: "https://pmc.ncbi.nlm.nih.gov/articles/PMC999/",
    });
    expect(b).toMatchObject({ id: "pmid-222", year: 2021, doi: null, abstract: "Plain.", oaUrl: null });
  });
});

describe("Crossref", () => {
  test("JATS の要旨を文にし、著者・年・掲載誌を読む。題名の無いものは外す", () => {
    const p = mapCrossrefWork(
      {
        DOI: "10.1177/ABC",
        title: ["Reading <i>Novels</i> Together"],
        author: [{ given: "Aya", family: "Sato" }, { name: "Reading Lab" }],
        issued: { "date-parts": [[2022, 5]] },
        "container-title": ["Poetics"],
        abstract: "<jats:title>Abstract</jats:title><jats:p>We study book clubs.</jats:p>",
        URL: "https://doi.org/10.1177/abc",
      },
      "main",
      now,
    );
    expect(p).toMatchObject({ id: "doi-10-1177-abc", title: "Reading Novels Together", authors: "Aya Sato, Reading Lab", year: 2022, venue: "Poetics", abstract: "We study book clubs.", source: "crossref" });
    expect(mapCrossrefWork({ DOI: "10.1/x" }, "main", now)).toBeNull();
  });
});

describe("Semantic Scholar", () => {
  test("DOI の論文、arXiv にしかない論文（arXiv の論文として扱う）、どちらも無い論文", () => {
    const a = mapS2Paper({ paperId: "p1", title: "A", year: 2023, authors: [{ name: "X Y" }], venue: "Nature", externalIds: { DOI: "10.1038/A" }, url: "https://www.semanticscholar.org/paper/p1", openAccessPdf: { url: "https://oa/a.pdf" } }, "main", now);
    expect(a).toMatchObject({ id: "doi-10-1038-a", doi: "10.1038/a", url: "https://doi.org/10.1038/a", source: "semanticscholar", venue: "Nature", oaUrl: "https://oa/a.pdf" });
    const b = mapS2Paper({ paperId: "p2", title: "B", externalIds: { ArXiv: "2401.00001" }, venue: "" }, "main", now);
    expect(b).toMatchObject({ id: "arxiv-2401.00001", doi: null, url: "https://arxiv.org/abs/2401.00001", source: "arxiv", venue: "arXiv" });
    expect(mapS2Paper({ paperId: "p5", title: "E", externalIds: { DOI: "10.48550/arXiv.2506.06915" }, venue: "Chemical Reviews" }, "main", now)).toMatchObject({ id: "arxiv-2506.06915", doi: null, source: "arxiv", venue: "Chemical Reviews" });
    const c = mapS2Paper({ paperId: "p3", title: "C", url: "https://www.semanticscholar.org/paper/p3" }, "main", now);
    expect(c).toMatchObject({ id: "s2-p3", doi: null, url: "https://www.semanticscholar.org/paper/p3" });
    expect(mapS2Paper({ paperId: "p4", title: " " }, "main", now)).toBeNull();
  });
});

test("タグと文字参照を外す", () => {
  expect(stripMarkup("<p>a&#x2013;b &#169; &lt;x&gt;</p>")).toBe("a–b © <x>");
  expect(stripMarkup("  ")).toBeNull();
});

test("PubMed などの語だけを書いた検索語も、検索語があるとみなす", () => {
  expect(hasPaperQueries({ queries: { a: { openalex: [], arxiv: [], pubmed: ["asthma[mh]"], category: "main" } } })).toBe(true);
  expect(hasPaperQueries({ queries: { a: { openalex: [], arxiv: [], category: "main" } } })).toBe(false);
});

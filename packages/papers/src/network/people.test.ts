import { describe, expect, test } from "bun:test";
import { toTopic } from "./fetch.js";
import { authorStats, topicStats, venueStats } from "./people.js";

const A = (name: string, id: string | null = null, institutions: string[] = []) => ({ name, id, institutions });

describe("人と場所・トピック", () => {
  const papers = [
    { id: "p1", venue: "Digital Journalism", authors: [A("Hana Tanaka", "A1", ["Univ X"]), A("Ken Sato", "A2")], topic: { id: "T1", name: "Misinformation", subfield: "Communication", field: "Social Sciences" } },
    { id: "p2", venue: "digital journalism ", authors: [A("H. Tanaka", "A1", ["Univ Y"]), A("Mia Lee", null)], topic: { id: "T2", name: "News Use", subfield: "Communication", field: "Social Sciences" } },
    { id: "p3", venue: null, authors: [A("Mia  Lee", null, ["Univ Z"])], topic: null },
    { id: "p4", venue: "arXiv", authors: Array.from({ length: 40 }, (_, i) => A(`Member ${i}`, `B${i}`)), topic: { id: "T3", name: "LLMs", subfield: "Artificial Intelligence", field: "Computer Science" } },
  ];

  test("著者：OpenAlex の ID で同じ人とみなし、無ければ名前（空白・大文字小文字を揃える）。大人数の論文では共著者を数えない", () => {
    const s = authorStats(papers);
    const tanaka = s.find((a) => a.key === "A1")!;
    expect(tanaka).toMatchObject({ name: "Hana Tanaka", papers: ["p1", "p2"], coauthors: 2 });
    expect(tanaka.institutions.sort()).toEqual(["Univ X", "Univ Y"]);
    expect(s.find((a) => a.key === "name:mia lee")!.papers).toEqual(["p2", "p3"]);
    expect(s.find((a) => a.key === "B0")!.coauthors).toBe(0);
    expect(s.slice(0, 2).map((a) => a.key)).toEqual(["A1", "name:mia lee"]);
  });

  test("掲載誌：大文字小文字と前後の空白を揃えて数え、無いものは数えない", () => {
    expect(venueStats(papers).map((v) => [v.name, v.papers.length])).toEqual([
      ["Digital Journalism", 2],
      ["arXiv", 1],
    ]);
  });

  test("トピック：subfield ごとにまとめ、中のトピックを本数の多い順に", () => {
    expect(topicStats(papers)).toEqual([
      { key: "Communication", field: "Social Sciences", papers: ["p1", "p2"], topics: [{ name: "Misinformation", n: 1 }, { name: "News Use", n: 1 }] },
      { key: "Artificial Intelligence", field: "Computer Science", papers: ["p4"], topics: [{ name: "LLMs", n: 1 }] },
    ]);
  });

  test("OpenAlex の primary_topic を読む", () => {
    expect(toTopic({ id: "https://openalex.org/T10", display_name: "Misinformation", subfield: { display_name: "Communication" }, field: { display_name: "Social Sciences" } })).toEqual({
      id: "T10",
      name: "Misinformation",
      subfield: "Communication",
      field: "Social Sciences",
    });
    expect(toTopic(null)).toBeNull();
  });
});

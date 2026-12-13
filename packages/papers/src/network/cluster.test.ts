import { describe, expect, test } from "bun:test";
import { clusterPapers, louvain, titleWords } from "./cluster.js";
import type { NetworkLink } from "./graph.js";
import { paperLinks, toEdgesCsv, toGraphML, toNodesCsv, toVosviewer } from "./export.js";

const P = (id: string, title: string, refs = 20) => ({ id, title, refs });

describe("まとまり", () => {
  // 2 つの群（a・b・c と x・y・z）を、弱い線 1 本でつなぐ
  const papers = [
    P("a", "Misinformation on social media platforms"),
    P("b", "Correcting misinformation with fact-checks"),
    P("c", "Fact-checks and misinformation sharing"),
    P("x", "Asthma medication adherence in children"),
    P("y", "Inhaled corticosteroids adherence"),
    P("z", "Childhood asthma adherence interventions"),
    P("lone", "Unrelated paper"),
  ];
  const links: NetworkLink[] = [
    { s: "a", t: "b", k: "share", w: 8 },
    { s: "b", t: "c", k: "share", w: 6 },
    { s: "a", t: "c", k: "cite" },
    { s: "x", t: "y", k: "share", w: 7 },
    { s: "y", t: "z", k: "share", w: 9 },
    { s: "x", t: "z", k: "share", w: 5 },
    { s: "c", t: "x", k: "share", w: 2 },
    { s: "a", t: "x", k: "author", who: "同じ人" },
  ];

  test("強くつながったものどうしを群にし、つながりの無い論文は群に入れない", () => {
    const { clusters, of } = clusterPapers(papers, links);
    expect(clusters.map((c) => [...c.ids].sort())).toEqual([
      ["a", "b", "c"],
      ["x", "y", "z"],
    ]);
    expect(of.has("lone")).toBe(false);
    expect(clusters[1].central[0]).toBe("y");
    expect(clusters[0].terms).toContain("misinformation");
    expect(clusters[1].terms).toContain("adherence");
  });

  test("同じ入力なら同じ結果", () => {
    expect(clusterPapers(papers, links)).toEqual(clusterPapers(papers, links));
  });

  test("Louvain：線が無ければ点ごとに別の群", () => {
    expect(louvain(3, new Map())).toEqual([0, 1, 2]);
  });

  test("題名の語：ありふれた語と複数形を外し、日本語は漢字・カタカナの連なり", () => {
    expect(titleWords("The Effects of Fact-checks on Social Networks")).toEqual(["fact-check", "social", "network"]);
    expect(titleWords("Countries, crisis and status")).toEqual(["country", "crisis", "status"]);
    expect(titleWords("ソーシャルメディアにおける誤情報と訂正")).toEqual(["ソーシャルメディア", "誤情報", "訂正"]);
  });
});

describe("書き出し", () => {
  const papers = [
    { id: "a", label: "Lee 2024", title: 'A "quoted" & <b>', year: 2024, venue: "J", cited: 3, status: "reviewed" as const, category: "c1", url: "https://e/a", authors: [{ name: "Lee", institutions: [] }], matched: true },
    { id: "b", label: "Kim 2023", title: "B, with comma", year: 2023, venue: null, cited: null, status: "queued" as const, category: "c1", url: "", authors: [], matched: false },
  ];
  const all: NetworkLink[] = [
    { s: "a", t: "b", k: "share", w: 3 },
    { s: "a", t: "b", k: "cite" },
    { s: "a", t: "I1", k: "inst" },
  ];
  const links = paperLinks({ links: all }, new Set(["a", "b"]));
  const input = { papers, links, clusterOf: new Map([["a", 1]]), categoryLabel: (c: string) => `分類${c}` };

  test("論文どうしの線だけを書き出す", () => expect(links.map((l) => l.k)).toEqual(["share", "cite"]));

  test("GraphML：文字を逃がし、引用には向きを付ける", () => {
    const g = toGraphML(input);
    expect(g).toContain('<data key="title">A &quot;quoted&quot; &amp; &lt;b&gt;</data>');
    expect(g).toContain('directed="true"');
    expect(g).toContain('<data key="category">分類c1</data>');
  });

  test("VOSviewer：同じ 2 本の線は 1 本にまとめ、重なりの本数と引用を足す", () => {
    const v = JSON.parse(toVosviewer(input));
    expect(v.network.links).toEqual([{ source_id: 1, target_id: 2, strength: 4 }]);
    expect(v.network.items[0]).toMatchObject({ id: 1, label: "Lee 2024", cluster: 1, weights: { Links: 1, Citations: 3 } });
    expect(v.network.items[1].cluster).toBeUndefined();
  });

  test("CSV：カンマや引用符を含む欄は囲む", () => {
    const n = toNodesCsv(input).split("\r\n");
    expect(n[0]).toBe("id,label,title,year,venue,cited_by,status,category,cluster,links,authors,url");
    expect(n[1]).toContain('"A ""quoted"" & <b>"');
    expect(n[2]).toContain('"B, with comma"');
    expect(toEdgesCsv(input).split("\r\n")[1]).toBe("a,b,share,3,");
  });
});

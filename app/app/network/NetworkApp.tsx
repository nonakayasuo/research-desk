"use client";

import * as d3 from "d3";
import { useEffect, useMemo, useRef, useState } from "react";
import type { NetworkFile, NetworkLink } from "@research-desk/papers/network/graph";
import { clusterPapers } from "@research-desk/papers/network/cluster";
import { authorStats, topicStats, venueStats } from "@research-desk/papers/network/people";
import { paperLinks, toEdgesCsv, toGraphML, toNodesCsv, toVosviewer } from "@research-desk/papers/network/export";
import type { Collection } from "@research-desk/papers/store/collections";
import { Download } from "lucide-react";
import { useCategoryLabel, useCategoryOrder } from "../CategoryLabels";
import { countryNames } from "../paper-view";
import { createStage } from "../graph/stage";
import { Button } from "../ui/button";
import { PageHeader } from "../ui/page-header";
import { SearchInput } from "../ui/search-input";
import { Segmented } from "../ui/segmented";
import { NetworkTimeline, type TimelineGroup } from "./NetworkTimeline";
import "./network.css";

type Kind = "p" | "i" | "r" | "a";
type Node = d3.SimulationNodeDatum & {
  id: string;
  t: Kind;
  label: string;
  title: string;
  /** 論文：分類、機関・土台の文献：本数 */
  cat?: string;
  n?: number;
  cited?: number | null;
  reviewed?: boolean;
  year?: number | null;
  /** 論文：OpenAlex のトピックの subfield */
  topic?: string;
  search: string;
};
/** wrote は画面だけで作る「論文 → 著者」の線（network.json には無い） */
type AnyLink = Omit<NetworkLink, "k"> & { k: NetworkLink["k"] | "wrote" };
type Link = d3.SimulationLinkDatum<Node> & AnyLink;
type View = "papers" | "inst" | "roots" | "authors";
type ColorBy = "cat" | "cluster" | "topic";

const VIEWS: { v: View; label: string; types: Kind[]; kinds: AnyLink["k"][] }[] = [
  { v: "papers", label: "論文どうし", types: ["p"], kinds: ["cite", "share", "author"] },
  { v: "inst", label: "大学・機関", types: ["p", "i"], kinds: ["inst", "author"] },
  { v: "roots", label: "土台の文献", types: ["p", "r"], kinds: ["root", "cite"] },
  { v: "authors", label: "著者", types: ["p", "a"], kinds: ["wrote"] },
];
const MAX_HUES = 7;
const R = (n: Node) => (n.t === "p" ? Math.min(5 + Math.sqrt(n.cited || 0) * 0.45, 20) : n.t === "i" ? 3.5 + (n.n ?? 1) * 2 : n.t === "a" ? 3 + (n.n ?? 1) * 1.6 : 3 + (n.n ?? 1) * 1.4);
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("ja-JP", { year: "numeric", month: "long", day: "numeric" });

export function NetworkApp({ data: all, collections, membership }: { data: NetworkFile; collections: Collection[]; membership: Record<string, string[]> }) {
  const catLabel = useCategoryLabel();
  // コレクションで絞ると、図・まとまり・集計・書き出しのすべてがそのコレクションの論文だけになる
  const [collection, setCollection] = useState("");
  // トピック（subfield）で絞る。色は絞る前の本数の多い順に固定で割り当てる（絞っても塗り直さない）
  const [topic, setTopic] = useState("");
  const allTopics = useMemo(() => topicStats(all.papers), [all]);
  const topicColor = useMemo(() => {
    const m = new Map(allTopics.map((t, i) => [t.key, i < MAX_HUES ? `var(--c${i})` : "var(--cx)"]));
    return (k: string | undefined) => (k && m.get(k)) || "var(--cx)";
  }, [allTopics]);
  const data = useMemo<NetworkFile>(() => {
    if (!collection && !topic) return all;
    const papers = all.papers.filter((p) => (!collection || membership[p.id]?.includes(collection)) && (!topic || p.topic?.subfield === topic));
    const ids = new Set(papers.map((p) => p.id));
    const links = all.links.filter((l) => ids.has(l.s) && (l.k === "inst" || l.k === "root" || ids.has(l.t)));
    const used = new Set(links.map((l) => l.t));
    const instN = new Map<string, number>();
    for (const l of links) if (l.k === "inst") instN.set(l.t, (instN.get(l.t) ?? 0) + 1);
    const rootN = new Map<string, number>();
    for (const l of links) if (l.k === "root") rootN.set(l.t, (rootN.get(l.t) ?? 0) + 1);
    return {
      ...all,
      papers,
      links,
      institutions: all.institutions.filter((i) => used.has(i.id)).map((i) => ({ ...i, n: instN.get(i.id) ?? 0 })).sort((a, b) => b.n - a.n),
      roots: all.roots.filter((r) => used.has(r.id)).map((r) => ({ ...r, n: rootN.get(r.id) ?? 0 })).filter((r) => r.n >= 2),
    };
  }, [all, collection, membership, topic]);
  const clustering = useMemo(() => clusterPapers(data.papers, data.links), [data]);
  const [colorBy, setColorBy] = useState<ColorBy>("cat");
  const catOrder = useCategoryOrder();
  // 分類の色は出てくる順に固定で割り当てる（絞り込んでも塗り直さない）。8 つ目以降は灰色
  const cats = useMemo(() => {
    const order = [...catOrder, ...all.papers.map((p) => p.category)];
    return [...new Set(order)].filter((c) => all.papers.some((p) => p.category === c));
  }, [all, catOrder]);
  const colorOf = useMemo(() => {
    const m = new Map(cats.map((c, i) => [c, i < MAX_HUES ? `var(--c${i})` : "var(--cx)"]));
    return (c: string) => m.get(c) ?? "var(--cx)";
  }, [cats]);

  const authors = useMemo(() => authorStats(data.papers), [data]);
  const venues = useMemo(() => venueStats(data.papers), [data]);
  const topics = useMemo(() => topicStats(data.papers), [data]);
  const { nodes, byId, adj, allLinks } = useMemo(() => {
    // 図に出す著者は、このセットに 2 本以上ある人（1 本だけの著者は論文の詳細で見える）
    const central = authors.filter((a) => a.papers.length >= 2);
    const wrote: AnyLink[] = central.flatMap((a) => a.papers.map((pid) => ({ s: pid, t: `a:${a.key}`, k: "wrote" as const })));
    const nodes: Node[] = [
      ...data.papers.map((p) => ({
        id: p.id, t: "p" as const, label: p.label, title: p.title, cat: p.category, cited: p.cited, reviewed: p.status === "reviewed", year: p.year,
        topic: p.topic?.subfield ?? "",
        search: `${p.label} ${p.title} ${p.venue ?? ""} ${p.topic?.name ?? ""} ${p.authors.map((a) => `${a.name} ${a.institutions.join(" ")}`).join(" ")}`.toLowerCase(),
      })),
      ...central.map((a) => ({ id: `a:${a.key}`, t: "a" as const, label: a.name, title: `${a.name}${a.institutions[0] ? `（${a.institutions[0]}）` : ""}`, n: a.papers.length, search: `${a.name} ${a.institutions.join(" ")}`.toLowerCase() })),
      // 図に出す機関は 2 本以上に出てくるものだけ（1 本だけの所属は詳細の著者欄で見える）
      ...data.institutions.filter((i) => i.n >= 2).map((i) => ({ id: i.id, t: "i" as const, label: i.name, title: i.name, n: i.n, search: i.name.toLowerCase() })),
      ...data.roots.map((r) => ({ id: r.id, t: "r" as const, label: r.label, title: r.title, n: r.n, search: `${r.label} ${r.title}`.toLowerCase() })),
    ];
    const allLinks: AnyLink[] = [...data.links, ...wrote];
    const adj = new Map<string, { o: string; k: AnyLink["k"]; w?: number; out: boolean; who?: string }[]>();
    const push = (a: string, v: { o: string; k: AnyLink["k"]; w?: number; out: boolean; who?: string }) => adj.set(a, [...(adj.get(a) ?? []), v]);
    for (const l of allLinks) {
      push(l.s, { o: l.t, k: l.k, w: l.w, out: true, who: l.who });
      push(l.t, { o: l.s, k: l.k, w: l.w, out: false, who: l.who });
    }
    return { nodes, byId: new Map(nodes.map((n) => [n.id, n])), adj, allLinks };
  }, [data, authors]);
  const paperById = useMemo(() => new Map(data.papers.map((p) => [p.id, p])), [data]);
  const instById = useMemo(() => new Map(data.institutions.map((i) => [i.id, i])), [data]);
  const rootById = useMemo(() => new Map(data.roots.map((r) => [r.id, r])), [data]);

  const [view, setView] = useState<View>("papers");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const figRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [years, setYears] = useState<{ from: number; to: number } | null>(null);
  const api = useRef<{ focus: (sel: string | null, q: string, years: { from: number; to: number } | null) => void; panTo: (id: string) => void } | null>(null);

  const clusterColor = (id: string) => {
    const c = clustering.of.get(id);
    return c && c <= MAX_HUES ? `var(--c${c - 1})` : "var(--cx)";
  };
  const paperColor = (n: Node) => (colorBy === "cluster" ? clusterColor(n.id) : colorBy === "topic" ? topicColor(n.topic) : colorOf(n.cat!));
  const colour = (n: Node) => (n.t === "p" ? paperColor(n) : n.t === "i" ? "var(--ink)" : n.t === "a" ? "var(--ink2)" : "var(--ink3)");

  // 図を組む（表示・絞り込みが変わったら組み直す）
  useEffect(() => {
    const stage = createStage(svgRef.current!, figRef.current!, { onBackgroundClick: () => setSel(null) });
    stage.svg.insert("defs", ":first-child").html('<marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10z" fill="var(--ink)"/></marker>');
    const gL = stage.links;
    const gN = stage.nodes;
    // 分類ごとに円周上へ島の中心を置く
    // 色分けが「まとまり」なら群ごと、「分類」なら分類ごとに島を作る
    const groups = colorBy === "cluster" ? clustering.clusters.map((c) => String(c.n)) : colorBy === "topic" ? topics.map((t) => t.key) : cats;
    const groupOf = (n: Node) => (colorBy === "cluster" ? String(clustering.of.get(n.id) ?? "") : colorBy === "topic" ? n.topic : n.cat);
    const center = (c?: string): [number, number] => {
      const { W, H } = stage.size();
      const i = c ? groups.indexOf(c) : -1;
      if (i < 0 || groups.length < 2) return [W / 2, H / 2];
      const a = (i / groups.length) * 2 * Math.PI - Math.PI / 2;
      return [W / 2 + Math.cos(a) * W * 0.3, H / 2 + Math.sin(a) * H * 0.3];
    };

    const cfg = VIEWS.find((x) => x.v === view)!;
    const { W: W0, H: H0 } = stage.size();
    let ns = nodes.filter((n) => cfg.types.includes(n.t) && !(n.t === "p" && hidden.has(n.cat!)));
    const ids = new Set(ns.map((n) => n.id));
    const ls: Link[] = allLinks.filter((l) => cfg.kinds.includes(l.k) && ids.has(l.s) && ids.has(l.t)).map((l) => ({ ...l, source: l.s, target: l.t }));
    const deg = new Set(ls.flatMap((l) => [l.s, l.t]));
    ns = ns.filter((n) => n.t === "p" || deg.has(n.id));
    for (const n of ns) {
      if (n.x == null) {
        const [cx, cy] = n.t === "p" ? center(groupOf(n)) : [W0 / 2, H0 / 2];
        n.x = cx + (Math.random() - 0.5) * 60;
        n.y = cy + (Math.random() - 0.5) * 60;
      }
    }

    const sym = d3.symbol();
    const shape = (n: Node) =>
      n.t === "p" ? sym.type(d3.symbolCircle).size(Math.PI * R(n) ** 2)() : n.t === "i" ? sym.type(d3.symbolSquare).size((R(n) * 1.8) ** 2)() : n.t === "a" ? sym.type(d3.symbolTriangle).size((R(n) * 2) ** 2)() : sym.type(d3.symbolDiamond).size((R(n) * 1.9) ** 2)();

    const linkSel = gL.selectAll<SVGLineElement, Link>("line").data(ls).join("line")
      .attr("class", (l) => `l ${l.k}`)
      .attr("marker-end", (l) => (l.k === "cite" ? "url(#arr)" : null))
      .style("stroke", (l) => {
        if (l.k !== "share") return null;
        const a = byId.get(l.s)!, b = byId.get(l.t)!;
        return groupOf(a) && groupOf(a) === groupOf(b) ? colour(a) : "var(--ink3)";
      })
      .style("stroke-width", (l) => (l.k === "share" ? 0.6 + (l.w ?? 1) * 0.45 : null));

    const nodeSel = gN.selectAll<SVGGElement, Node>("g.n").data(ns, (d) => d.id).join((enter) => {
      const g = enter.append("g").attr("class", (d) => `n ${d.t}`);
      g.append("path");
      g.append("text").attr("y", 4);
      g.append("title");
      return g;
    });
    nodeSel.select("path").attr("d", shape)
      .attr("fill", (d) => (d.t === "p" && !d.reviewed) || d.t === "r" ? "var(--surface)" : colour(d))
      .attr("stroke", colour)
      .attr("stroke-width", (d) => (d.t === "p" ? 2.2 : 1.5));
    nodeSel.select("text")
      .text((d) => (d.t === "i" && d.label.length > 34 ? `${d.label.slice(0, 32)}…` : d.label))
      .attr("class", (d) => ((d.t === "i" && (d.n ?? 0) < 2) || (d.t === "r" && (d.n ?? 0) < 4) ? "hid" : null));
    nodeSel.select("title").text((d) => d.title || d.label);

    const sim = d3.forceSimulation<Node>(ns)
      .force("link", d3.forceLink<Node, Link>(ls).id((d) => d.id)
        .distance((l) => (l.k === "share" ? 70 - Math.min(l.w ?? 1, 8) * 3 : l.k === "cite" ? 55 : l.k === "author" ? 45 : 60))
        .strength((l) => (l.k === "share" ? Math.min(0.04 * (l.w ?? 1), 0.35) : l.k === "inst" || l.k === "root" ? 0.07 : 0.3)))
      .force("charge", d3.forceManyBody<Node>().strength((n) => (n.t === "p" ? -150 : -50)))
      .force("x", d3.forceX<Node>((n) => (n.t === "p" ? center(groupOf(n))[0] : stage.size().W / 2)).strength((n) => (n.t === "p" ? 0.08 : 0.01)))
      .force("y", d3.forceY<Node>((n) => (n.t === "p" ? center(groupOf(n))[1] : stage.size().H / 2)).strength((n) => (n.t === "p" ? 0.08 : 0.01)))
      .force("collide", d3.forceCollide<Node>((n) => R(n) + 4));

    const tick = () => {
      const { W } = stage.size();
      stage.clamp(ns, (n) => R(n as Node));
      linkSel.each(function (l) {
        const s = l.source as Node, t = l.target as Node;
        let x2 = t.x!, y2 = t.y!;
        if (l.k === "cite") {
          const dx = t.x! - s.x!, dy = t.y! - s.y!, d = Math.hypot(dx, dy) || 1;
          x2 = t.x! - (dx / d) * (R(t) + 3);
          y2 = t.y! - (dy / d) * (R(t) + 3);
        }
        this.setAttribute("x1", String(s.x));
        this.setAttribute("y1", String(s.y));
        this.setAttribute("x2", String(x2));
        this.setAttribute("y2", String(y2));
      });
      nodeSel.attr("transform", (d) => `translate(${d.x},${d.y})`);
      nodeSel.select("text")
        .attr("text-anchor", (d) => (d.x! > W * 0.82 ? "end" : "start"))
        .attr("x", (d) => (d.x! > W * 0.82 ? -(R(d) + 4) : R(d) + 4));
    };
    stage.run(sim, tick);

    nodeSel
      .on("click", (e, d) => { e.stopPropagation(); setSel(d.id); })
      .call(stage.drag(sim));

    api.current = {
      focus: (s, q, yr) => {
        let focus: Set<string> | null = null;
        if (s && ids.has(s)) {
          focus = new Set([s]);
          for (const l of ls) {
            if ((l.source as Node).id === s) focus.add((l.target as Node).id);
            if ((l.target as Node).id === s) focus.add((l.source as Node).id);
          }
        } else if (q) {
          focus = new Set(ns.filter((n) => n.search.includes(q)).map((n) => n.id));
        } else if (yr) {
          focus = new Set(ns.filter((n) => n.t === "p" && n.year != null && n.year >= yr.from && n.year <= yr.to).map((n) => n.id));
        }
        nodeSel.classed("dim", (d) => !!focus && !focus.has(d.id)).classed("on", (d) => d.id === s).classed("show", (d) => !!focus && focus.has(d.id));
        linkSel.classed("dim", (l) => {
          if (!focus) return false;
          const a = (l.source as Node).id, b = (l.target as Node).id;
          return s && ids.has(s) ? a !== s && b !== s : !(focus.has(a) && focus.has(b));
        });
      },
      panTo: (id) => {
        const n = byId.get(id);
        if (n?.x != null) stage.panTo(n.x, n.y!);
      },
    };
    api.current.focus(selRef.current, queryRef.current, yearsRef.current);

    return () => stage.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, hidden, nodes, allLinks, data, cats, colorBy, clustering, topics]);

  const selRef = useRef(sel);
  const queryRef = useRef(query);
  const yearsRef = useRef(years);
  selRef.current = sel;
  queryRef.current = query;
  yearsRef.current = years;
  useEffect(() => { api.current?.focus(sel, query, years); }, [sel, query, years]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSel(null); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const goTo = (id: string) => {
    const n = byId.get(id);
    if (!n) return;
    if (n.t === "p" && hidden.has(n.cat!)) setHidden((h) => { const x = new Set(h); x.delete(n.cat!); return x; });
    const need: View = n.t === "i" ? "inst" : n.t === "r" ? "roots" : n.t === "a" ? "authors" : view;
    if (need !== view) setView(need);
    setSel(id);
    setTimeout(() => api.current?.panTo(id), need !== view ? 600 : 0);
    figRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  // 集計
  const counts = useMemo(() => {
    const k = (x: NetworkLink["k"]) => data.links.filter((l) => l.k === x).length;
    const byCountry = new Map<string, Set<string>>();
    for (const l of data.links) {
      if (l.k !== "inst") continue;
      const c = instById.get(l.t)?.country;
      if (c) byCountry.set(c, (byCountry.get(c) ?? new Set()).add(l.s));
    }
    const all = [...byCountry].map(([c, s]) => ({ c, n: s.size })).sort((a, b) => b.n - a.n);
    const countries = all.slice(0, 12);
    const restCountries = all.length - countries.length;
    const degree = new Map<string, number>();
    for (const l of data.links) if (l.k === "cite" || l.k === "share" || l.k === "author") for (const x of [l.s, l.t]) degree.set(x, (degree.get(x) ?? 0) + 1);
    return { cite: k("cite"), share: k("share"), countries, restCountries, degree };
  }, [data, instById]);
  const topInst = data.institutions.filter((i) => i.n >= 2);
  const starts = [...data.papers].sort((a, b) => (counts.degree.get(b.id) ?? 0) - (counts.degree.get(a.id) ?? 0)).slice(0, 6);

  const Item = ({ id, extra, dot }: { id: string; extra?: string; dot?: string }) => {
    const n = byId.get(id);
    if (!n) return null;
    const t = n.t === "p" ? `${n.label}：${n.title.length > 54 ? `${n.title.slice(0, 54)}…` : n.title}` : n.label;
    return (
      <button type="button" onClick={() => goTo(id)} className="flex min-h-9 w-full items-baseline gap-2 rounded-md px-1 py-1.5 text-left text-[0.86rem] hover:bg-surface2">
        <i className="inline-block size-2.5 flex-none rounded-full" style={{ background: dot ?? colour(n) }} />
        <span>{t}</span>
        {extra ? <em className="ml-auto whitespace-nowrap not-italic text-ink3 tabular-nums">{extra}</em> : null}
      </button>
    );
  };
  const Group = ({ h, items }: { h: string; items: React.ReactNode[] }) =>
    items.length ? (
      <>
        <h3 className="mt-4 mb-1 text-[0.82rem] font-semibold text-ink2">{h}（{items.length}）</h3>
        <div className="flex flex-col">{items}</div>
      </>
    ) : null;

  const panel = () => {
    const rel = sel ? adj.get(sel) ?? [] : [];
    const close = (
      <Button className="float-right ml-2" onClick={() => setSel(null)}>
        閉じる
      </Button>
    );
    const p = sel ? paperById.get(sel) : undefined;
    if (p) {
      return (
        <>
          {close}
          <p className="text-[0.8rem] font-semibold" style={{ color: "var(--ink2)" }}>
            <i className="mr-1.5 inline-block size-2.5 rounded-full" style={{ background: colorOf(p.category) }} />
            {catLabel(p.category)}・{p.status === "reviewed" ? "読了" : "採用"}
            {clustering.of.has(p.id) ? (
              <>
                ・<i className="mx-1 inline-block size-2.5 rounded-full" style={{ background: clusterColor(p.id) }} />
                まとまり {clustering.of.get(p.id)}
              </>
            ) : null}
          </p>
          <h2 className="mt-1 font-serif text-lg font-bold leading-snug">
            <a href={`/?id=${encodeURIComponent(p.id)}`} className="text-ink hover:text-accent">{p.title}</a>
          </h2>
          <p className="mt-1 text-[0.86rem] text-ink2">
            {[p.year, p.venue, p.cited != null ? `被引用 ${p.cited}` : null].filter((v) => v != null && v !== "").join("　")}
            {p.url ? <>　<a href={p.url} target="_blank" rel="noopener noreferrer" className="text-accent">原文</a></> : null}
          </p>
          {p.topic ? (
            <p className="mt-1 text-[0.86rem] text-ink2">
              <i className="mr-1.5 inline-block size-2.5 rounded-full" style={{ background: topicColor(p.topic.subfield ?? undefined) }} />
              トピック：{p.topic.name}
              <span className="text-ink3">（{[p.topic.subfield, p.topic.field].filter(Boolean).join("・")}）</span>
            </p>
          ) : null}
          {!p.matched ? <p className="mt-1 text-[0.86rem] text-ink2">OpenAlex に無いため、参考文献のつながりはわかりません。</p> : null}
          <h3 className="mt-4 mb-1 text-[0.82rem] font-semibold text-ink2">著者と所属（{p.authors.length}名）</h3>
          <ul className="text-[0.86rem]">
            {p.authors.map((a, i) => (
              <li key={i} className="border-b border-border py-1">
                <b>{a.name}</b>
                <span className="block text-[0.8rem] text-ink2">{a.institutions.length ? a.institutions.join(" / ") : "所属不明"}</span>
              </li>
            ))}
          </ul>
          <Group h="このセットから引用している" items={rel.filter((r) => r.k === "cite" && r.out).map((r) => <Item key={r.o} id={r.o} />)} />
          <Group h="このセットで引用されている" items={rel.filter((r) => r.k === "cite" && !r.out).map((r) => <Item key={r.o} id={r.o} />)} />
          <Group h="同じ著者がいる" items={rel.filter((r) => r.k === "author").map((r, i) => <Item key={`${r.o}${i}`} id={r.o} extra={r.who} />)} />
          <Group h="参考文献が重なる" items={rel.filter((r) => r.k === "share").sort((a, b) => (b.w ?? 0) - (a.w ?? 0)).map((r) => <Item key={r.o} id={r.o} extra={`${r.w}本`} />)} />
          <Group h="引いている土台の文献" items={rel.filter((r) => r.k === "root").map((r) => <Item key={r.o} id={r.o} />)} />
        </>
      );
    }
    const inst = sel ? instById.get(sel) : undefined;
    if (inst) {
      return (
        <>
          {close}
          <p className="text-[0.8rem] font-semibold text-ink2">大学・研究機関{inst.country ? `（${countryNames([inst.country])}）` : ""}</p>
          <h2 className="mt-1 font-serif text-lg font-bold leading-snug">{inst.name}</h2>
          <p className="mt-1 text-[0.86rem] text-ink2">{inst.n}本の論文に所属する著者がいる</p>
          <Group
            h="論文と著者"
            items={rel.filter((r) => r.k === "inst").map((r) => (
              <Item key={r.o} id={r.o} extra={paperById.get(r.o)?.authors.filter((a) => a.institutions.includes(inst.name)).map((a) => a.name).join(", ")} />
            ))}
          />
        </>
      );
    }
    const au = sel?.startsWith("a:") ? authors.find((a) => `a:${a.key}` === sel) : undefined;
    if (au) {
      const co = new Map<string, number>();
      for (const pid of au.papers) for (const a of paperById.get(pid)?.authors ?? []) if (a.name !== au.name) co.set(a.name, (co.get(a.name) ?? 0) + 1);
      const coTop = [...co].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12);
      return (
        <>
          {close}
          <p className="text-[0.8rem] font-semibold text-ink2">著者</p>
          <h2 className="mt-1 font-serif text-lg font-bold leading-snug">
            {au.key.startsWith("A") ? (
              <a href={`https://openalex.org/${au.key}`} target="_blank" rel="noopener noreferrer" className="text-ink hover:text-accent">{au.name}</a>
            ) : au.name}
          </h2>
          <p className="mt-1 text-[0.86rem] text-ink2">
            このセットに {au.papers.length} 本・共著者 {au.coauthors} 人{au.institutions.length ? `・${au.institutions.slice(0, 2).join(" / ")}` : ""}
          </p>
          <Group h="論文" items={au.papers.map((pid) => <Item key={pid} id={pid} />)} />
          {coTop.length ? (
            <>
              <h3 className="mt-4 mb-1 text-[0.82rem] font-semibold text-ink2">よく一緒に書いている人</h3>
              <ul className="text-[0.86rem]">
                {coTop.map(([name, n]) => (
                  <li key={name} className="flex border-b border-border py-1">
                    {name}
                    <em className="ml-auto not-italic text-ink3 tabular-nums">{n}本</em>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      );
    }
    const rt = sel ? rootById.get(sel) : undefined;
    if (rt) {
      return (
        <>
          {close}
          <p className="text-[0.8rem] font-semibold text-ink2">土台の文献（セット外）</p>
          <h2 className="mt-1 font-serif text-lg font-bold leading-snug">
            <a href={`https://openalex.org/${rt.id}`} target="_blank" rel="noopener noreferrer" className="text-ink hover:text-accent">{rt.title}</a>
          </h2>
          <p className="mt-1 text-[0.86rem] text-ink2">{rt.year}　第一著者 {rt.label.replace(/ \d+$/, "")}{rt.institution ? `（${rt.institution}）` : ""}</p>
          <Group h="このセットで引いている論文" items={rel.filter((r) => r.k === "root").map((r) => <Item key={r.o} id={r.o} />)} />
        </>
      );
    }
    return (
      <>
        <h2 className="font-serif text-lg font-bold">読み方</h2>
        <p className="mt-2 text-[0.9rem]">点は論文で、色は分類です（「色分け」を「まとまり」にすると、参考文献の重なりで分けた群の色になります）。塗りつぶしは読了、白抜きは採用（未読）。点をクリックすると、著者と所属、つながっている論文がここに出ます。</p>
        <p className="mt-2 text-[0.9rem]">「大学・機関」に切り替えると、論文と著者の所属先がつながります。「土台の文献」は、セットの3本以上が共通して引いているセット外の文献です。「著者」は、セットに2本以上ある著者と、その論文をつなぎます（共著者どうしは同じ論文を介してつながります）。</p>
        <Group h="つながりの多い論文" items={starts.map((p) => <Item key={p.id} id={p.id} extra={`${counts.degree.get(p.id) ?? 0}本`} />)} />
      </>
    );
  };

  const Rows = ({ rows }: { rows: { key: string; label: string; n: number; onClick?: () => void }[] }) => {
    const max = Math.max(1, ...rows.map((r) => r.n));
    return (
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] items-center gap-x-3 gap-y-1.5 text-[0.86rem]">
        {rows.map((r) => (
          <div key={r.key} className="contents">
            {r.onClick ? (
              <button type="button" onClick={r.onClick} className="truncate text-left hover:text-accent">{r.label}</button>
            ) : (
              <span className="truncate">{r.label}</span>
            )}
            <div className="h-3 rounded-sm" style={{ width: `${(r.n / max) * 100}%`, background: "var(--c0)" }} />
            <em className="not-italic text-ink2 tabular-nums">{r.n}本</em>
          </div>
        ))}
      </div>
    );
  };

  // 年ごとの流れの群：色分けに合わせて、まとまりか分類
  const tlGroups: TimelineGroup[] =
    colorBy === "cluster"
      ? [
          ...clustering.clusters.map((c) => ({ key: String(c.n), short: `まとまり ${c.n}`, label: `まとまり ${c.n}${c.terms[0] ? `（${c.terms.slice(0, 2).join("・")}）` : ""}`, color: c.n <= MAX_HUES ? `var(--c${c.n - 1})` : "var(--cx)" })),
          { key: "", label: "どこにも入らない", color: "var(--cx)" },
        ]
      : colorBy === "topic"
        ? [...topics.map((t) => ({ key: t.key, label: t.key, color: topicColor(t.key) })), { key: "", label: "トピック不明", color: "var(--cx)" }]
        : cats.map((c) => ({ key: c, label: catLabel(c), color: colorOf(c) }));
  const tlGroupOf = useMemo(
    () =>
      colorBy === "cluster"
        ? (id: string) => String(clustering.of.get(id) ?? "")
        : colorBy === "topic"
          ? (id: string) => paperById.get(id)?.topic?.subfield ?? ""
          : (id: string) => paperById.get(id)?.category ?? "",
    [colorBy, clustering, paperById],
  );
  const tlPapers = useMemo(() => data.papers.filter((p) => !hidden.has(p.category)), [data, hidden]);

  const download = (kind: "graphml" | "vosviewer" | "nodes" | "edges") => {
    const input = { papers: data.papers, links: paperLinks(data, new Set(data.papers.map((p) => p.id))), clusterOf: clustering.of, categoryLabel: catLabel };
    const [body, ext, type] =
      kind === "graphml"
        ? [toGraphML(input), "graphml", "application/xml"]
        : kind === "vosviewer"
          ? [toVosviewer(input), "vosviewer.json", "application/json"]
          : kind === "nodes"
            ? [`\ufeff${toNodesCsv(input)}`, "papers.csv", "text/csv"]
            : [`\ufeff${toEdgesCsv(input)}`, "links.csv", "text/csv"];
    const name = collections.find((c) => c.id === collection)?.name;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([body], { type: `${type};charset=utf-8` }));
    a.download = `network${name ? `-${name.replace(/[\\/:*?"<>|\s]+/g, "_")}` : ""}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const stat = (v: number, l: string) => (
    <div className="pt-2.5 pr-2">
      <b className="block font-serif text-[1.7rem] leading-tight tabular-nums">{v}</b>
      <span className="text-[0.8rem] text-ink2">{l}</span>
    </div>
  );

  return (
    <main className="net mx-auto max-w-[1280px] px-5 pb-12">
      <PageHeader
        section="network"
        title="論文どうしのつながり"
        lead="「採用」「読了」の論文を、OpenAlex の参考文献・著者・所属で結んだ図です。2026 年前後の新しい論文はまだほとんど引用されていないので、主に「同じ文献を参考にしているか」で近さを見ています。"
        aside={
          <div className="grid w-full grid-cols-4 border-t border-ink md:w-auto md:min-w-[440px]">
            {stat(data.papers.length, "論文")}
            {stat(counts.cite, "直接の引用")}
            {stat(counts.share, "参考文献の重なり")}
            {stat(data.institutions.length, "大学・研究機関")}
          </div>
        }
      />

      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border pt-3.5">
        <Segmented label="表示" value={view} onValueChange={setView} options={VIEWS.map((x) => ({ value: x.v, label: x.label }))} />
        <Segmented
          label="色分け"
          value={colorBy}
          onValueChange={setColorBy}
          options={[
            { value: "cat", label: "分類" },
            { value: "cluster", label: "まとまり" },
            ...(allTopics.length ? [{ value: "topic" as const, label: "トピック" }] : []),
          ]}
        />
        {allTopics.length ? (
          <label className="inline-flex items-center gap-2 text-[0.84rem] font-semibold text-ink2">
            トピック
            <select
              value={topic}
              onChange={(e) => { setTopic(e.target.value); setSel(null); }}
              className="min-h-9 max-w-56 rounded-card-sm border border-border bg-surface px-2 text-[0.84rem] text-ink outline-none focus:border-accent"
            >
              <option value="">すべて</option>
              {allTopics.map((t) => (
                <option key={t.key} value={t.key}>{t.key}（{t.papers.length}）</option>
              ))}
            </select>
          </label>
        ) : null}
        {collections.length ? (
          <label className="inline-flex items-center gap-2 text-[0.84rem] font-semibold text-ink2">
            コレクション
            <select
              value={collection}
              onChange={(e) => { setCollection(e.target.value); setSel(null); }}
              className="min-h-9 rounded-card-sm border border-border bg-surface px-2 text-[0.84rem] text-ink outline-none focus:border-accent"
            >
              <option value="">すべて（採用・読了）</option>
              {collections.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="flex flex-wrap gap-1.5" aria-label="分類で絞り込む">
          {cats.map((c) => {
            const on = !hidden.has(c);
            return (
              <button
                key={c}
                type="button"
                aria-pressed={on}
                onClick={() => setHidden((h) => { const x = new Set(h); if (on) x.add(c); else x.delete(c); return x; })}
                className={`inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full border px-3 text-[0.84rem] font-semibold transition-colors ${on ? "border-border bg-surface text-ink2 hover:border-accent" : "border-dashed border-border text-ink3 line-through hover:text-ink2"}`}
              >
                <i className="inline-block size-2.5 rounded-full" style={on ? { background: colorBy === "cat" ? colorOf(c) : "var(--ink3)" } : { border: `2px solid ${colorBy === "cat" ? colorOf(c) : "var(--ink3)"}` }} />
                {catLabel(c)}
              </button>
            );
          })}
        </div>
        <SearchInput
          label="著者・大学・題名で探す"
          value={query}
          placeholder="著者・大学・題名で探す"
          onChange={(e) => { setQuery(e.target.value.trim().toLowerCase()); setSel(null); }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !query) return;
            const m = nodes.find((n) => n.search.includes(query));
            if (m) goTo(m.id);
          }}
          className="w-[min(280px,100%)] md:ml-auto"
        />
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[0.8rem] text-ink2">
        <span className="inline-flex items-center gap-1.5"><svg width="26" height="10" aria-hidden><line x1="0" y1="5" x2="20" y2="5" stroke="var(--ink)" strokeWidth="1.6" /><path d="M20 1 L26 5 L20 9z" fill="var(--ink)" /></svg>直接の引用</span>
        <span className="inline-flex items-center gap-1.5"><svg width="26" height="10" aria-hidden><line x1="0" y1="5" x2="26" y2="5" stroke="var(--ink3)" strokeWidth="3" strokeOpacity=".55" /></svg>参考文献の重なり（太いほど多い）</span>
        <span className="inline-flex items-center gap-1.5"><svg width="26" height="10" aria-hidden><line x1="0" y1="5" x2="26" y2="5" stroke="var(--accent)" strokeWidth="2" strokeDasharray="5 4" /></svg>同じ著者</span>
        <span className="inline-flex items-center gap-1.5"><svg width="12" height="12" aria-hidden><circle cx="6" cy="6" r="5" fill="var(--ink)" /></svg>読了</span>
        <span className="inline-flex items-center gap-1.5"><svg width="12" height="12" aria-hidden><circle cx="6" cy="6" r="4.5" fill="var(--surface)" stroke="var(--ink)" strokeWidth="2" /></svg>採用（未読）</span>
        <span className="inline-flex items-center gap-1.5"><svg width="12" height="12" aria-hidden><rect x="1" y="1" width="10" height="10" fill="var(--ink)" /></svg>大学・機関</span>
        <span className="inline-flex items-center gap-1.5"><svg width="12" height="12" aria-hidden><path d="M6 0 L12 6 L6 12 L0 6z" fill="none" stroke="var(--ink3)" strokeWidth="1.5" /></svg>土台の文献（セット外）</span>
        <span className="inline-flex items-center gap-1.5"><svg width="12" height="12" aria-hidden><path d="M6 1 L11 11 L1 11z" fill="var(--ink2)" /></svg>著者（2本以上）</span>
        <span>点の大きさ＝被引用数</span>
      </div>
      {colorBy !== "cat" ? (
        <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[0.8rem] text-ink2" aria-label="色の凡例">
          {(colorBy === "cluster"
            ? clustering.clusters.slice(0, MAX_HUES).map((c) => ({ k: String(c.n), label: `まとまり ${c.n}${c.terms[0] ? `（${c.terms.slice(0, 2).join("・")}）` : ""}`, color: `var(--c${c.n - 1})` }))
            : allTopics.slice(0, MAX_HUES).map((t) => ({ k: t.key, label: t.key, color: topicColor(t.key) }))
          ).map((g) => (
            <li key={g.k} className="inline-flex items-center gap-1.5">
              <i className="inline-block size-2.5 rounded-full" style={{ background: g.color }} />
              {g.label}
            </li>
          ))}
          <li className="inline-flex items-center gap-1.5">
            <i className="inline-block size-2.5 rounded-full" style={{ background: "var(--cx)" }} />
            {colorBy === "cluster" ? "そのほか・どこにも入らない" : "そのほか・不明"}
          </li>
        </ul>
      ) : null}

      <div className="mt-4 grid border-y border-border md:grid-cols-[minmax(0,1fr)_340px]">
        <div ref={figRef} className="relative h-[clamp(520px,72vh,780px)] bg-surface">
          <svg ref={svgRef} role="img" aria-label="論文どうしのつながりのネットワーク図" className="absolute inset-0 size-full cursor-grab touch-none" />
          <span className="pointer-events-none absolute bottom-2.5 left-3 text-[0.8rem] text-ink2">点をクリック／ドラッグで移動／ホイール・ピンチで拡大</span>
        </div>
        <aside aria-live="polite" className="overflow-auto border-t border-border bg-surface2 p-5 md:max-h-[clamp(520px,72vh,780px)] md:border-t-0 md:border-l">
          {panel()}
        </aside>
      </div>

      <section className="mt-8">
        <h2 className="mb-1 font-serif text-xl font-bold">まとまり</h2>
        <p className="mb-3 text-[0.84rem] text-ink2">
          同じ文献を参考にしている・引用し合っている論文どうしを群に分けたもの（Louvain 法）。語は、その群の題名に多くほかの群に少ない語です。
          {data.papers.length - clustering.of.size > 0 ? `どの群にも入らない論文が ${data.papers.length - clustering.of.size} 本あります。` : ""}
        </p>
        {clustering.clusters.length ? (
          <ol className="grid gap-x-8 gap-y-4 md:grid-cols-2">
            {clustering.clusters.map((c) => (
              <li key={c.n} className="border-t border-border pt-2.5">
                <p className="flex items-baseline gap-2 text-[0.92rem] font-bold">
                  <i className="inline-block size-3 flex-none translate-y-0.5 rounded-full" style={{ background: c.n <= MAX_HUES ? `var(--c${c.n - 1})` : "var(--cx)" }} />
                  まとまり {c.n}
                  <span className="text-[0.8rem] font-normal text-ink2 tabular-nums">{c.ids.length}本</span>
                  {c.terms.length ? <span className="min-w-0 truncate text-[0.82rem] font-normal text-ink2">{c.terms.join("・")}</span> : null}
                </p>
                <div className="mt-1 flex flex-col">{c.central.map((id) => <Item key={id} id={id} dot={clusterColor(id)} />)}</div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-ink2">まだ群に分けられるほどのつながりがありません。</p>
        )}
      </section>

      <section className="mt-8">
        <h2 className="mb-1 font-serif text-xl font-bold">年ごとの流れ</h2>
        <p className="mb-3 text-[0.84rem] text-ink2">
          出た年ごとの本数を、{colorBy === "cluster" ? "まとまり" : "分類"}ごとに積んだもの（上の「色分け」で切り替え）。柱を押すと、その年の論文を図で強調します。
          {years ? (
            <button type="button" onClick={() => setYears(null)} className="ml-2 cursor-pointer font-semibold text-accent hover:underline">
              {years.from === years.to ? years.from : `${years.from}–${years.to}`} 年の強調を外す
            </button>
          ) : null}
        </p>
        <NetworkTimeline papers={tlPapers} groups={tlGroups} groupOf={tlGroupOf} focus={years} onFocus={(r) => { setYears(r); setSel(null); setQuery(""); if (r) figRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }} onPick={goTo} />
      </section>

      <section className="mt-8 grid gap-x-12 gap-y-7 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div>
          <h2 className="mb-1 font-serif text-xl font-bold">中心の著者</h2>
          <p className="mb-3 text-[0.82rem] text-ink2">このセットでの本数の多い順（同じなら共著者の多い順）。2 本以上ある人は、図の「著者」で論文とつながります。</p>
          {authors.length ? (
            <table className="w-full text-left text-[0.86rem]">
              <thead className="text-[0.78rem] text-ink2">
                <tr><th className="pb-1 font-normal">著者</th><th className="pb-1 text-right font-normal">本数</th><th className="pb-1 text-right font-normal">共著者</th></tr>
              </thead>
              <tbody>
                {authors.slice(0, 10).map((a) => (
                  <tr key={a.key} className="border-t border-border">
                    <td className="py-1 pr-2">
                      <button
                        type="button"
                        onClick={() => (a.papers.length >= 2 ? goTo(`a:${a.key}`) : goTo(a.papers[0]))}
                        className="cursor-pointer text-left hover:text-accent"
                      >
                        {a.name}
                      </button>
                      {a.institutions[0] ? <span className="block truncate text-[0.76rem] text-ink3">{a.institutions[0]}</span> : null}
                    </td>
                    <td className="text-right tabular-nums">{a.papers.length}</td>
                    <td className="text-right tabular-nums">{a.coauthors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-ink2">まだありません。</p>
          )}
        </div>
        <div>
          <h2 className="mb-1 font-serif text-xl font-bold">掲載誌</h2>
          <p className="mb-3 text-[0.82rem] text-ink2">押すと、その掲載誌の論文を図で強調します。</p>
          {venues.length ? (
            <Rows rows={venues.slice(0, 10).map((v) => ({ key: v.name, label: v.name, n: v.papers.length, onClick: () => { setSel(null); setYears(null); setQuery(v.name.toLowerCase()); figRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); } }))} />
          ) : (
            <p className="text-ink2">まだありません。</p>
          )}
          {venues.length > 10 ? <p className="mt-2 text-[0.8rem] text-ink2">ほかに {venues.length - 10} 誌。</p> : null}
        </div>
      </section>

      {allTopics.length ? (
        <section className="mt-8">
          <h2 className="mb-1 font-serif text-xl font-bold">トピック</h2>
          <p className="mb-3 text-[0.82rem] text-ink2">
            OpenAlex が論文ごとに付けた主なトピックを、領域（subfield）でまとめたもの。押すとその領域の論文だけに絞ります。
            {topic ? (
              <button type="button" onClick={() => setTopic("")} className="ml-2 cursor-pointer font-semibold text-accent hover:underline">絞り込みを外す</button>
            ) : null}
          </p>
          <ul className="grid gap-x-8 gap-y-3 md:grid-cols-2">
            {topics.map((t) => (
              <li key={t.key} className="border-t border-border pt-2">
                <button type="button" onClick={() => { setTopic(topic === t.key ? "" : t.key); setSel(null); }} className="flex w-full cursor-pointer items-baseline gap-2 text-left text-[0.9rem] font-semibold hover:text-accent">
                  <i className="inline-block size-2.5 flex-none rounded-full" style={{ background: topicColor(t.key) }} />
                  {t.key}
                  <span className="text-[0.78rem] font-normal text-ink3">{t.field}</span>
                  <em className="ml-auto not-italic font-normal text-ink2 tabular-nums">{t.papers.length}本</em>
                </button>
                <p className="mt-0.5 pl-4.5 text-[0.8rem] text-ink2">{t.topics.slice(0, 3).map((x) => `${x.name}（${x.n}）`).join("、")}{t.topics.length > 3 ? ` ほか ${t.topics.length - 3}` : ""}</p>
              </li>
            ))}
          </ul>
          {data.papers.some((p) => p.topic === undefined) ? (
            <p className="mt-2 text-[0.8rem] text-ink2">トピックの無い論文があります。<code>bun run papers:network</code> で作り直すと入ります。</p>
          ) : null}
        </section>
      ) : null}

      <section className="mt-8 grid gap-x-12 gap-y-7 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div>
          <h2 className="mb-3 font-serif text-xl font-bold">2本以上に出てくる大学・研究機関</h2>
          {topInst.length ? (
            <Rows rows={topInst.map((i) => ({ key: i.id, label: i.name, n: i.n, onClick: () => goTo(i.id) }))} />
          ) : (
            <p className="text-ink2">まだありません。</p>
          )}
        </div>
        <div>
          <h2 className="mb-3 font-serif text-xl font-bold">国別の論文数</h2>
          <Rows rows={counts.countries.map((c) => ({ key: c.c, label: countryNames([c.c]), n: c.n }))} />
          <p className="mt-2 text-[0.8rem] text-ink2">
            著者の所属がわかった論文を、国ごとに1本と数えたもの。{counts.restCountries > 0 ? `ほかに${counts.restCountries}か国。` : ""}
          </p>
        </div>
      </section>

      <details className="mt-8">
        <summary className="cursor-pointer font-semibold">表で見る（{data.papers.length}本）</summary>
        <table className="mt-3 w-full text-left text-[0.86rem]">
          <thead className="text-ink2">
            <tr><th className="py-1 pr-3">論文</th><th className="pr-3">分類</th><th className="pr-3 text-right">まとまり</th><th className="pr-3 text-right">被引用</th><th className="text-right">つながり</th></tr>
          </thead>
          <tbody>
            {[...data.papers].sort((a, b) => (counts.degree.get(b.id) ?? 0) - (counts.degree.get(a.id) ?? 0)).map((p) => (
              <tr key={p.id} className="border-t border-border">
                <td className="py-1 pr-3"><button type="button" onClick={() => goTo(p.id)} className="text-left hover:text-accent"><b>{p.label}</b> {p.title}</button></td>
                <td className="pr-3 whitespace-nowrap">{catLabel(p.category)}</td>
                <td className="pr-3 text-right tabular-nums">{clustering.of.get(p.id) ?? "—"}</td>
                <td className="pr-3 text-right tabular-nums">{p.cited ?? "—"}</td>
                <td className="text-right tabular-nums">{counts.degree.get(p.id) ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      <section className="mt-8 flex flex-wrap items-center gap-2">
        <h2 className="mr-2 font-serif text-lg font-bold">書き出す</h2>
        <Button onClick={() => download("graphml")} title="Gephi・Cytoscape などで開ける形">
          <Download aria-hidden />
          GraphML
        </Button>
        <Button onClick={() => download("vosviewer")} title="VOSviewer の JSON 形式">
          <Download aria-hidden />
          VOSviewer
        </Button>
        <Button onClick={() => download("nodes")} title="論文の表（まとまりの番号つき）">
          <Download aria-hidden />
          CSV（論文）
        </Button>
        <Button onClick={() => download("edges")} title="論文どうしの線の表">
          <Download aria-hidden />
          CSV（線）
        </Button>
        <span className="text-[0.8rem] text-ink2">今の絞り込み（コレクション）の論文と、論文どうしの線を書き出します。</span>
      </section>

      <p className="mt-8 text-[0.8rem] text-ink2">
        {fmtDate(data.generatedAt)}に OpenAlex から作成（<code>bun run papers:network</code> で作り直す）。DOI、arXiv ID、題名の順で照合。OpenAlex に無い論文は著者名だけでつないでいます。所属は論文に書かれた時点のもの。
      </p>
    </main>
  );
}

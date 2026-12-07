"use client";

import * as d3 from "d3";
import { useEffect, useMemo, useRef, useState } from "react";
import type { NetworkFile, NetworkLink } from "@research-desk/papers/network/graph";
import { useCategoryLabel, useCategoryOrder } from "../CategoryLabels";
import { countryNames } from "../paper-view";
import "./network.css";

type Kind = "p" | "i" | "r";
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
  search: string;
};
type Link = d3.SimulationLinkDatum<Node> & NetworkLink;
type View = "papers" | "inst" | "roots";

const VIEWS: { v: View; label: string; types: Kind[]; kinds: NetworkLink["k"][] }[] = [
  { v: "papers", label: "論文どうし", types: ["p"], kinds: ["cite", "share", "author"] },
  { v: "inst", label: "大学・機関", types: ["p", "i"], kinds: ["inst", "author"] },
  { v: "roots", label: "土台の文献", types: ["p", "r"], kinds: ["root", "cite"] },
];
const MAX_HUES = 7;
const R = (n: Node) => (n.t === "p" ? Math.min(5 + Math.sqrt(n.cited || 0) * 0.45, 20) : n.t === "i" ? 3.5 + (n.n ?? 1) * 2 : 3 + (n.n ?? 1) * 1.4);
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("ja-JP", { year: "numeric", month: "long", day: "numeric" });

export function NetworkApp({ data }: { data: NetworkFile }) {
  const catLabel = useCategoryLabel();
  const catOrder = useCategoryOrder();
  // 分類の色は出てくる順に固定で割り当てる（絞り込んでも塗り直さない）。8 つ目以降は灰色
  const cats = useMemo(() => {
    const order = [...catOrder, ...data.papers.map((p) => p.category)];
    return [...new Set(order)].filter((c) => data.papers.some((p) => p.category === c));
  }, [data, catOrder]);
  const colorOf = useMemo(() => {
    const m = new Map(cats.map((c, i) => [c, i < MAX_HUES ? `var(--c${i})` : "var(--cx)"]));
    return (c: string) => m.get(c) ?? "var(--cx)";
  }, [cats]);

  const { nodes, byId, adj } = useMemo(() => {
    const nodes: Node[] = [
      ...data.papers.map((p) => ({
        id: p.id, t: "p" as const, label: p.label, title: p.title, cat: p.category, cited: p.cited, reviewed: p.status === "reviewed",
        search: `${p.label} ${p.title} ${p.authors.map((a) => `${a.name} ${a.institutions.join(" ")}`).join(" ")}`.toLowerCase(),
      })),
      // 図に出す機関は 2 本以上に出てくるものだけ（1 本だけの所属は詳細の著者欄で見える）
      ...data.institutions.filter((i) => i.n >= 2).map((i) => ({ id: i.id, t: "i" as const, label: i.name, title: i.name, n: i.n, search: i.name.toLowerCase() })),
      ...data.roots.map((r) => ({ id: r.id, t: "r" as const, label: r.label, title: r.title, n: r.n, search: `${r.label} ${r.title}`.toLowerCase() })),
    ];
    const adj = new Map<string, { o: string; k: NetworkLink["k"]; w?: number; out: boolean; who?: string }[]>();
    const push = (a: string, v: { o: string; k: NetworkLink["k"]; w?: number; out: boolean; who?: string }) => adj.set(a, [...(adj.get(a) ?? []), v]);
    for (const l of data.links) {
      push(l.s, { o: l.t, k: l.k, w: l.w, out: true, who: l.who });
      push(l.t, { o: l.s, k: l.k, w: l.w, out: false, who: l.who });
    }
    return { nodes, byId: new Map(nodes.map((n) => [n.id, n])), adj };
  }, [data]);
  const paperById = useMemo(() => new Map(data.papers.map((p) => [p.id, p])), [data]);
  const instById = useMemo(() => new Map(data.institutions.map((i) => [i.id, i])), [data]);
  const rootById = useMemo(() => new Map(data.roots.map((r) => [r.id, r])), [data]);

  const [view, setView] = useState<View>("papers");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const figRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const api = useRef<{ focus: (sel: string | null, q: string) => void; panTo: (id: string) => void } | null>(null);

  const colour = (n: Node) => (n.t === "p" ? colorOf(n.cat!) : n.t === "i" ? "var(--ink)" : "var(--ink3)");

  // 図を組む（表示・絞り込みが変わったら組み直す）
  useEffect(() => {
    const fig = figRef.current!;
    const svg = d3.select(svgRef.current!);
    svg.selectAll("*").remove();
    svg.append("defs").html('<marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10z" fill="var(--ink)"/></marker>');
    const root = svg.append("g");
    const gL = root.append("g");
    const gN = root.append("g");
    const zoom = d3.zoom<SVGSVGElement, unknown>().scaleExtent([0.4, 4]).on("zoom", (e) => root.attr("transform", e.transform));
    svg.call(zoom).on("dblclick.zoom", null);
    svg.on("click", (e) => { if (e.target === svg.node()) setSel(null); });

    let W = fig.clientWidth;
    let H = fig.clientHeight;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // 分類ごとに円周上へ島の中心を置く
    const center = (c?: string): [number, number] => {
      const i = c ? cats.indexOf(c) : -1;
      if (i < 0 || cats.length < 2) return [W / 2, H / 2];
      const a = (i / cats.length) * 2 * Math.PI - Math.PI / 2;
      return [W / 2 + Math.cos(a) * W * 0.3, H / 2 + Math.sin(a) * H * 0.3];
    };

    const cfg = VIEWS.find((x) => x.v === view)!;
    let ns = nodes.filter((n) => cfg.types.includes(n.t) && !(n.t === "p" && hidden.has(n.cat!)));
    const ids = new Set(ns.map((n) => n.id));
    const ls: Link[] = data.links.filter((l) => cfg.kinds.includes(l.k) && ids.has(l.s) && ids.has(l.t)).map((l) => ({ ...l, source: l.s, target: l.t }));
    const deg = new Set(ls.flatMap((l) => [l.s, l.t]));
    ns = ns.filter((n) => n.t === "p" || deg.has(n.id));
    for (const n of ns) {
      if (n.x == null) {
        const [cx, cy] = n.t === "p" ? center(n.cat) : [W / 2, H / 2];
        n.x = cx + (Math.random() - 0.5) * 60;
        n.y = cy + (Math.random() - 0.5) * 60;
      }
    }

    const sym = d3.symbol();
    const shape = (n: Node) =>
      n.t === "p" ? sym.type(d3.symbolCircle).size(Math.PI * R(n) ** 2)() : n.t === "i" ? sym.type(d3.symbolSquare).size((R(n) * 1.8) ** 2)() : sym.type(d3.symbolDiamond).size((R(n) * 1.9) ** 2)();

    const linkSel = gL.selectAll<SVGLineElement, Link>("line").data(ls).join("line")
      .attr("class", (l) => `l ${l.k}`)
      .attr("marker-end", (l) => (l.k === "cite" ? "url(#arr)" : null))
      .style("stroke", (l) => {
        if (l.k !== "share") return null;
        const a = byId.get(l.s)!, b = byId.get(l.t)!;
        return a.cat === b.cat ? colorOf(a.cat!) : "var(--ink3)";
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
      .force("x", d3.forceX<Node>((n) => (n.t === "p" ? center(n.cat)[0] : W / 2)).strength((n) => (n.t === "p" ? 0.08 : 0.01)))
      .force("y", d3.forceY<Node>((n) => (n.t === "p" ? center(n.cat)[1] : H / 2)).strength((n) => (n.t === "p" ? 0.08 : 0.01)))
      .force("collide", d3.forceCollide<Node>((n) => R(n) + 4));

    const tick = () => {
      for (const n of ns) {
        const r = R(n) + 2;
        n.x = Math.max(r, Math.min(W - r, n.x!));
        n.y = Math.max(r, Math.min(H - r, n.y!));
      }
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
    sim.on("tick", tick);
    if (reduced) {
      sim.stop();
      for (let i = 0; i < 300; i++) sim.tick();
      tick();
    }

    nodeSel
      .on("click", (e, d) => { e.stopPropagation(); setSel(d.id); })
      .call(d3.drag<SVGGElement, Node>()
        .on("start", (e, d) => { if (!e.active) sim.alphaTarget(0.2).restart(); d.fx = d.x; d.fy = d.y; })
        .on("drag", (e, d) => { d.fx = e.x; d.fy = e.y; })
        .on("end", (e, d) => { if (!e.active) sim.alphaTarget(0); d.fx = null; d.fy = null; }));

    api.current = {
      focus: (s, q) => {
        let focus: Set<string> | null = null;
        if (s && ids.has(s)) {
          focus = new Set([s]);
          for (const l of ls) {
            if ((l.source as Node).id === s) focus.add((l.target as Node).id);
            if ((l.target as Node).id === s) focus.add((l.source as Node).id);
          }
        } else if (q) {
          focus = new Set(ns.filter((n) => n.search.includes(q)).map((n) => n.id));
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
        if (n?.x != null) svg.transition().duration(reduced ? 0 : 500).call(zoom.translateTo, n.x, n.y!);
      },
    };
    api.current.focus(selRef.current, queryRef.current);

    const ro = new ResizeObserver(() => {
      const w = fig.clientWidth, h = fig.clientHeight;
      if (Math.abs(w - W) < 4 && Math.abs(h - H) < 4) return;
      W = w;
      H = h;
      sim.alpha(0.5).restart();
    });
    ro.observe(fig);
    return () => { sim.stop(); ro.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, hidden, nodes, data, cats]);

  const selRef = useRef(sel);
  const queryRef = useRef(query);
  selRef.current = sel;
  queryRef.current = query;
  useEffect(() => { api.current?.focus(sel, query); }, [sel, query]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSel(null); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const goTo = (id: string) => {
    const n = byId.get(id);
    if (!n) return;
    if (n.t === "p" && hidden.has(n.cat!)) setHidden((h) => { const x = new Set(h); x.delete(n.cat!); return x; });
    const need: View = n.t === "i" ? "inst" : n.t === "r" ? "roots" : view;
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

  const Item = ({ id, extra }: { id: string; extra?: string }) => {
    const n = byId.get(id);
    if (!n) return null;
    const t = n.t === "p" ? `${n.label}：${n.title.length > 54 ? `${n.title.slice(0, 54)}…` : n.title}` : n.label;
    return (
      <button type="button" onClick={() => goTo(id)} className="flex min-h-9 w-full items-baseline gap-2 rounded-md px-1 py-1.5 text-left text-[0.86rem] hover:bg-surface2">
        <i className="inline-block size-2.5 flex-none rounded-full" style={{ background: colour(n) }} />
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
      <button type="button" onClick={() => setSel(null)} className="float-right min-h-9 rounded-md border border-border bg-surface px-2.5 text-[0.8rem]">
        閉じる
      </button>
    );
    const p = sel ? paperById.get(sel) : undefined;
    if (p) {
      return (
        <>
          {close}
          <p className="text-[0.8rem] font-semibold" style={{ color: "var(--ink2)" }}>
            <i className="mr-1.5 inline-block size-2.5 rounded-full" style={{ background: colorOf(p.category) }} />
            {catLabel(p.category)}・{p.status === "reviewed" ? "読了" : "採用"}
          </p>
          <h2 className="mt-1 font-serif text-lg font-bold leading-snug">
            <a href={`/?id=${encodeURIComponent(p.id)}`} className="text-ink hover:text-accent">{p.title}</a>
          </h2>
          <p className="mt-1 text-[0.86rem] text-ink2">
            {[p.year, p.venue, p.cited != null ? `被引用 ${p.cited}` : null].filter((v) => v != null && v !== "").join("　")}
            {p.url ? <>　<a href={p.url} target="_blank" rel="noopener noreferrer" className="text-accent">原文</a></> : null}
          </p>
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
        <p className="mt-2 text-[0.9rem]">点は論文で、色は分類です。塗りつぶしは読了、白抜きは採用（未読）。点をクリックすると、著者と所属、つながっている論文がここに出ます。</p>
        <p className="mt-2 text-[0.9rem]">「大学・機関」に切り替えると、論文と著者の所属先がつながります。「土台の文献」は、セットの3本以上が共通して引いているセット外の文献です。</p>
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

  const stat = (v: number, l: string) => (
    <div className="pt-2.5 pr-2">
      <b className="block font-serif text-[1.7rem] leading-tight tabular-nums">{v}</b>
      <span className="text-[0.8rem] text-ink2">{l}</span>
    </div>
  );

  return (
    <main className="net mx-auto max-w-[1280px] px-5 pb-12">
      <header className="grid items-end gap-x-10 gap-y-5 pt-7 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div>
          <h1 className="font-serif text-[1.9rem] font-bold leading-tight">論文どうしのつながり</h1>
          <p className="mt-2 max-w-[62ch] text-ink2">
            「採用」「読了」の論文を、OpenAlex の参考文献・著者・所属で結んだ図です。2026 年前後の新しい論文はまだほとんど引用されていないので、主に「同じ文献を参考にしているか」で近さを見ています。
          </p>
        </div>
        <div className="grid grid-cols-4 border-t border-ink">
          {stat(data.papers.length, "論文")}
          {stat(counts.cite, "直接の引用")}
          {stat(counts.share, "参考文献の重なり")}
          {stat(data.institutions.length, "大学・研究機関")}
        </div>
      </header>

      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border pt-3.5">
        <div role="group" aria-label="表示" className="inline-flex overflow-hidden rounded-lg border border-ink">
          {VIEWS.map((x) => (
            <button
              key={x.v}
              type="button"
              aria-pressed={view === x.v}
              onClick={() => setView(x.v)}
              className={`min-h-11 border-r border-ink px-3.5 text-[0.88rem] font-semibold last:border-r-0 ${view === x.v ? "bg-ink text-surface" : ""}`}
            >
              {x.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5" aria-label="分類で絞り込む">
          {cats.map((c) => {
            const on = !hidden.has(c);
            return (
              <button
                key={c}
                type="button"
                aria-pressed={on}
                onClick={() => setHidden((h) => { const x = new Set(h); if (on) x.add(c); else x.delete(c); return x; })}
                className={`inline-flex min-h-10 items-center gap-2 rounded-full border border-border px-3 text-[0.86rem] ${on ? "" : "text-ink3 line-through"}`}
              >
                <i className="inline-block size-2.5 rounded-full" style={on ? { background: colorOf(c) } : { border: `2px solid ${colorOf(c)}` }} />
                {catLabel(c)}
              </button>
            );
          })}
        </div>
        <input
          type="search"
          value={query}
          placeholder="著者・大学・題名で探す"
          aria-label="著者・大学・題名で探す"
          onChange={(e) => { setQuery(e.target.value.trim().toLowerCase()); setSel(null); }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !query) return;
            const m = nodes.find((n) => n.search.includes(query));
            if (m) goTo(m.id);
          }}
          className="min-h-11 w-[min(260px,100%)] rounded-lg border border-ink3 bg-surface px-3"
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
        <span>点の大きさ＝被引用数</span>
      </div>

      <div className="mt-4 grid border-y border-border md:grid-cols-[minmax(0,1fr)_340px]">
        <div ref={figRef} className="relative h-[clamp(520px,72vh,780px)] bg-surface">
          <svg ref={svgRef} role="img" aria-label="論文どうしのつながりのネットワーク図" className="absolute inset-0 size-full cursor-grab touch-none" />
          <span className="pointer-events-none absolute bottom-2.5 left-3 text-[0.8rem] text-ink2">点をクリック／ドラッグで移動／ホイール・ピンチで拡大</span>
        </div>
        <aside aria-live="polite" className="overflow-auto border-t border-border bg-surface2 p-5 md:max-h-[clamp(520px,72vh,780px)] md:border-t-0 md:border-l">
          {panel()}
        </aside>
      </div>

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
            <tr><th className="py-1 pr-3">論文</th><th className="pr-3">分類</th><th className="pr-3 text-right">被引用</th><th className="text-right">つながり</th></tr>
          </thead>
          <tbody>
            {[...data.papers].sort((a, b) => (counts.degree.get(b.id) ?? 0) - (counts.degree.get(a.id) ?? 0)).map((p) => (
              <tr key={p.id} className="border-t border-border">
                <td className="py-1 pr-3"><button type="button" onClick={() => goTo(p.id)} className="text-left hover:text-accent"><b>{p.label}</b> {p.title}</button></td>
                <td className="pr-3 whitespace-nowrap">{catLabel(p.category)}</td>
                <td className="pr-3 text-right tabular-nums">{p.cited ?? "—"}</td>
                <td className="text-right tabular-nums">{counts.degree.get(p.id) ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      <p className="mt-8 text-[0.8rem] text-ink2">
        {fmtDate(data.generatedAt)}に OpenAlex から作成（<code>bun run papers:network</code> で作り直す）。DOI、arXiv ID、題名の順で照合。OpenAlex に無い論文は著者名だけでつないでいます。所属は論文に書かれた時点のもの。
      </p>
    </main>
  );
}

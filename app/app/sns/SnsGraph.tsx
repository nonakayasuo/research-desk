"use client";

// 誰が誰に反応したかの図（内部用。ハンドルを出すので、手元の画面だけで使う）。
// 点はアカウント、色はコミュニティ（大きい順に 7 色、それより後は灰色）、大きさは PageRank。
// 描くのは PageRank 上位 150 のアカウントと、その間の辺だけ

import type { NetworkResult } from "@research-desk/sns/analysis/network";
import * as d3 from "d3";
import { useEffect, useMemo, useRef } from "react";
import { createStage, esc } from "../graph/stage";
import { hue } from "./format";

type G = NonNullable<NetworkResult["graph"]>;
type Node = d3.SimulationNodeDatum & G["nodes"][number];
type Link = d3.SimulationLinkDatum<Node> & { weight: number };

export function SnsGraph({ graph, communityRank, selected, onSelect }: { graph: G; communityRank: Map<number, number>; selected: string | null; onSelect: (id: string | null) => void }) {
  const figRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const focusRef = useRef<(id: string | null) => void>(() => {});
  const maxRank = useMemo(() => Math.max(1e-9, ...graph.nodes.map((n) => n.pagerank)), [graph]);
  const R = (n: Node) => 3.5 + Math.sqrt(n.pagerank / maxRank) * 11;

  useEffect(() => {
    const stage = createStage(svgRef.current!, figRef.current!, { onBackgroundClick: () => onSelect(null) });
    const { W, H } = stage.size();
    // 入力が同じなら同じ配置になるよう、初めの位置は ID から決める（乱数を使わない）
    const ns: Node[] = graph.nodes.map((n, i) => {
      const a = (i / Math.max(graph.nodes.length, 1)) * 2 * Math.PI;
      return { ...n, x: W / 2 + Math.cos(a) * W * 0.3, y: H / 2 + Math.sin(a) * H * 0.3 };
    });
    const ls: Link[] = graph.links.map((l) => ({ source: l.source, target: l.target, weight: l.weight }));
    const color = (n: Node) => hue(communityRank.get(n.community) ?? 99);

    const linkSel = stage.links
      .selectAll<SVGLineElement, Link>("line")
      .data(ls)
      .join("line")
      .attr("stroke", "var(--ink3)")
      .attr("stroke-opacity", 0.35)
      .attr("stroke-width", (l) => Math.min(0.8 + Math.log2(l.weight) * 0.8, 4));
    const nodeSel = stage.nodes
      .selectAll<SVGCircleElement, Node>("circle")
      .data(ns, (d) => d.id)
      .join("circle")
      .attr("r", R)
      .attr("fill", color)
      .attr("stroke", "var(--surface)")
      .attr("stroke-width", 1.5)
      .style("cursor", "pointer")
      .on("click", (e, d) => {
        e.stopPropagation();
        onSelect(d.id);
      })
      .on("mousemove", (e, d) => stage.tooltip.show(e, `<b>@${esc(d.handle)}</b><br>PageRank ${d.pagerank.toFixed(4)}`))
      .on("mouseleave", () => stage.tooltip.hide());

    const sim = d3
      .forceSimulation<Node>(ns)
      .force("link", d3.forceLink<Node, Link>(ls).id((d) => d.id).distance(40).strength(0.4))
      .force("charge", d3.forceManyBody<Node>().strength(-60))
      .force("x", d3.forceX<Node>(() => stage.size().W / 2).strength(0.05))
      .force("y", d3.forceY<Node>(() => stage.size().H / 2).strength(0.05))
      .force("collide", d3.forceCollide<Node>((n) => R(n) + 2));
    stage.run(sim, () => {
      stage.clamp(ns, (n) => R(n as Node));
      linkSel
        .attr("x1", (l) => (l.source as Node).x!)
        .attr("y1", (l) => (l.source as Node).y!)
        .attr("x2", (l) => (l.target as Node).x!)
        .attr("y2", (l) => (l.target as Node).y!);
      nodeSel.attr("cx", (d) => d.x!).attr("cy", (d) => d.y!);
    });
    nodeSel.call(stage.drag(sim) as unknown as (s: typeof nodeSel) => void);

    focusRef.current = (id) => {
      const near = new Set<string>();
      if (id) {
        near.add(id);
        for (const l of ls) {
          const s = (l.source as Node).id;
          const t = (l.target as Node).id;
          if (s === id) near.add(t);
          if (t === id) near.add(s);
        }
      }
      nodeSel.attr("opacity", (d) => (!id || near.has(d.id) ? 1 : 0.15)).attr("stroke", (d) => (d.id === id ? "var(--ink)" : "var(--surface)"));
      linkSel.attr("stroke-opacity", (l) => (!id ? 0.35 : (l.source as Node).id === id || (l.target as Node).id === id ? 0.8 : 0.05));
      const n = id ? ns.find((x) => x.id === id) : undefined;
      if (n?.x != null) stage.panTo(n.x, n.y!);
    };
    focusRef.current(selected);
    return () => stage.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, communityRank]);

  useEffect(() => focusRef.current(selected), [selected]);

  return (
    <div ref={figRef} className="relative h-[clamp(420px,60vh,640px)] bg-surface">
      <svg ref={svgRef} role="img" aria-label="誰が誰に反応したかのネットワーク図" className="absolute inset-0 size-full cursor-grab touch-none" />
      <span className="pointer-events-none absolute bottom-2.5 left-3 text-[0.8rem] text-ink2">点をクリック／ドラッグで移動／ホイール・ピンチで拡大</span>
    </div>
  );
}

// d3 の描画の土台（力学レイアウト・ズーム・ドラッグ・ツールチップ・大きさの追従）。
// 論文の「つながり」と SNS の図が使う。点と線の意味づけ（色・形・力の強さ）は使う側に置く。

import * as d3 from "d3";

export type StageNode = d3.SimulationNodeDatum & { id: string };

export type Stage = {
  svg: d3.Selection<SVGSVGElement, unknown, null, undefined>;
  /** ズームで動かす層。線（links）を点（nodes）の下に置く */
  links: d3.Selection<SVGGElement, unknown, null, undefined>;
  nodes: d3.Selection<SVGGElement, unknown, null, undefined>;
  size: () => { W: number; H: number };
  /** 動きを減らす設定（prefers-reduced-motion）か */
  reduced: boolean;
  /** 点を画面の中央へ動かす */
  panTo: (x: number, y: number) => void;
  /** 力学レイアウトを始める。動きを減らす設定なら、先に落ち着かせてから 1 回だけ描く */
  run: <N extends StageNode>(sim: d3.Simulation<N, undefined>, tick: () => void) => void;
  /** 点をドラッグで動かせるようにする */
  drag: <N extends StageNode>(sim: d3.Simulation<N, undefined>) => d3.DragBehavior<SVGGElement, N, N | d3.SubjectPosition>;
  /** 点を枠の中に収める */
  clamp: (nodes: StageNode[], radius: (n: StageNode) => number) => void;
  tooltip: { show: (e: MouseEvent, html: string) => void; hide: () => void };
  /** 片付け（useEffect の後始末で呼ぶ） */
  destroy: () => void;
};

export function createStage(
  svgEl: SVGSVGElement,
  figEl: HTMLElement,
  opts: { scaleExtent?: [number, number]; onBackgroundClick?: () => void; onResize?: () => void } = {},
): Stage {
  const svg = d3.select(svgEl);
  svg.selectAll("*").remove();
  const root = svg.append("g");
  const links = root.append("g");
  const nodes = root.append("g");
  const zoom = d3.zoom<SVGSVGElement, unknown>().scaleExtent(opts.scaleExtent ?? [0.4, 4]).on("zoom", (e) => root.attr("transform", e.transform));
  svg.call(zoom).on("dblclick.zoom", null);
  svg.on("click", (e) => {
    if (e.target === svgEl) opts.onBackgroundClick?.();
  });

  let W = figEl.clientWidth;
  let H = figEl.clientHeight;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sims: d3.Simulation<StageNode, undefined>[] = [];

  // ツールチップは図の枠の中に 1 つだけ置く
  const tip = d3
    .select(figEl)
    .append("div")
    .attr("role", "tooltip")
    .attr("class", "pointer-events-none absolute z-10 hidden max-w-[280px] rounded-md border border-border bg-surface px-2.5 py-1.5 text-[0.8rem] leading-snug text-ink shadow-card-lg");

  const ro = new ResizeObserver(() => {
    const w = figEl.clientWidth;
    const h = figEl.clientHeight;
    if (Math.abs(w - W) < 4 && Math.abs(h - H) < 4) return;
    W = w;
    H = h;
    opts.onResize?.();
    for (const s of sims) {
      // forceX・forceY の目標は初期化のときに一度だけ計算されるので、枠の大きさが変わったら計算し直す
      for (const name of ["x", "y"]) (s.force(name) as { initialize?: (n: StageNode[], r: () => number) => void } | undefined)?.initialize?.(s.nodes(), Math.random);
      s.alpha(0.5).restart();
    }
  });
  ro.observe(figEl);

  return {
    svg,
    links,
    nodes,
    size: () => ({ W, H }),
    reduced,
    panTo: (x, y) => svg.transition().duration(reduced ? 0 : 500).call(zoom.translateTo, x, y),
    run: (sim, tick) => {
      sims.push(sim as unknown as d3.Simulation<StageNode, undefined>);
      sim.on("tick", tick);
      if (reduced) {
        sim.stop();
        for (let i = 0; i < 300; i++) sim.tick();
        tick();
      }
    },
    drag: <N extends StageNode>(sim: d3.Simulation<N, undefined>) =>
      d3
        .drag<SVGGElement, N>()
        .on("start", (e, d) => {
          if (!e.active) sim.alphaTarget(0.2).restart();
          d.fx = d.x;
          d.fy = d.y;
        })
        .on("drag", (e, d) => {
          d.fx = e.x;
          d.fy = e.y;
        })
        .on("end", (e, d) => {
          if (!e.active) sim.alphaTarget(0);
          d.fx = null;
          d.fy = null;
        }),
    clamp: (ns, radius) => {
      for (const n of ns) {
        const r = radius(n) + 2;
        n.x = Math.max(r, Math.min(W - r, n.x!));
        n.y = Math.max(r, Math.min(H - r, n.y!));
      }
    },
    tooltip: {
      show: (e, html) => {
        const box = figEl.getBoundingClientRect();
        const x = e.clientX - box.left + 12;
        const y = e.clientY - box.top + 12;
        tip.html(html).classed("hidden", false).style("left", `${Math.min(x, W - 290)}px`).style("top", `${y}px`);
      },
      hide: () => {
        tip.classed("hidden", true);
      },
    },
    destroy: () => {
      for (const s of sims) s.stop();
      ro.disconnect();
      tip.remove();
    },
  };
}

/** ツールチップに入れる文字を HTML として安全にする */
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

"use client";

import { groupSpans, RECENT_YEARS, yearBins } from "@research-desk/papers/network/timeline";
import { useEffect, useMemo, useRef, useState } from "react";

export type TimelineGroup = { key: string; label: string; color: string; /** 帯の行の見出し（短く） */ short?: string };
type Paper = { id: string; year: number | null; label: string; title: string };
type Tip = { x: number; y: number; lines: string[] } | null;

const PAD_L = 184;
const PAD_R = 64;
const COL_H = 180;
const TOP = 24;
const ROW = 38;
/** 同じ年の点は縦にこの数まで重ね、残りは「+n」で示す */
const STACK = 5;

/**
 * 年ごとの流れ（docs/library-design.md §5）。
 * 上：年ごとの本数を群（まとまり・分類）で積んだ柱。柱を押すと、その年の論文を図で強調する
 * 下：群ごとに、論文を年の位置に並べた帯（線は最初から最後まで、縦の印は真ん中の年）。点を押すとその論文へ
 */
export function NetworkTimeline({
  papers,
  groups,
  groupOf,
  focus,
  onFocus,
  onPick,
}: {
  papers: Paper[];
  groups: TimelineGroup[];
  groupOf: (id: string) => string;
  focus: { from: number; to: number } | null;
  onFocus: (r: { from: number; to: number } | null) => void;
  onPick: (id: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(900);
  const [tip, setTip] = useState<Tip>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(360, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const order = groups.map((g) => g.key);
  const byKey = useMemo(() => new Map(groups.map((g) => [g.key, g])), [groups]);
  const { bins, noYear } = useMemo(() => yearBins(papers, groupOf, order), [papers, groupOf, order.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const spans = useMemo(() => groupSpans(papers, groupOf, order), [papers, groupOf, order.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const paperById = useMemo(() => new Map(papers.map((p) => [p.id, p])), [papers]);

  if (!bins.length) return <p className="text-ink2">年のわかる論文がありません。</p>;

  const start = bins[0].from;
  const step = bins.length > 1 ? bins[1].from - bins[0].from : 1;
  const end = bins[bins.length - 1].from + step - 1;
  const plotW = W - PAD_L - PAD_R;
  const unit = plotW / (end - start + 1);
  const x = (year: number) => PAD_L + (year - start + 0.5) * unit;
  const colW = Math.min(24, Math.max(4, unit * step - 6));
  const maxN = Math.max(...bins.map((b) => b.total));
  const tickStep = maxN <= 5 ? 1 : maxN <= 12 ? 2 : maxN <= 30 ? 5 : Math.ceil(maxN / 4 / 10) * 10;
  const yMax = Math.ceil(maxN / tickStep) * tickStep;
  const y = (n: number) => TOP + COL_H - (n / yMax) * COL_H;
  const ticks = Array.from({ length: yMax / tickStep + 1 }, (_, i) => i * tickStep);
  // 目盛りの年は、詰まりすぎないように間引く
  const every = Math.max(1, Math.ceil(36 / (unit * step)));
  const colTotalH = TOP + COL_H + 26;

  // 帯：同じ年の点は縦に少しずつずらす
  const rowsH = spans.length * ROW + 24;
  const show = (e: React.MouseEvent, lines: string[]) => {
    const r = box.current!.getBoundingClientRect();
    setTip({ x: e.clientX - r.left, y: e.clientY - r.top, lines });
  };
  const inFocus = (from: number, to: number) => !focus || (from <= focus.to && to >= focus.from);
  const label = (k: string) => byKey.get(k)?.label ?? k;
  const color = (k: string) => byKey.get(k)?.color ?? "var(--cx)";

  return (
    <div ref={box} className="relative" onMouseLeave={() => setTip(null)}>
      <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.8rem] text-ink2" aria-label="凡例">
        {groups.filter((g) => spans.some((s) => s.key === g.key)).map((g) => (
          <li key={g.key} className="inline-flex items-center gap-1.5">
            <i className="inline-block size-2.5 rounded-full" style={{ background: g.color }} />
            {g.label}
          </li>
        ))}
      </ul>

      <svg width={W} height={colTotalH} role="img" aria-label="年ごとの論文の本数（群ごとに積んだ柱）" className="block">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD_L} x2={W - PAD_R} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
            <text x={PAD_L - 8} y={y(t) + 4} textAnchor="end" className="fill-ink3 text-[11px] tabular-nums">{t}</text>
          </g>
        ))}
        <text x={PAD_L - 8} y={10} textAnchor="end" className="fill-ink3 text-[11px]">（本）</text>
        {bins.map((b, i) => {
          const cx = x((b.from + b.from + step - 1) / 2);
          let acc = 0;
          const dim = !inFocus(b.from, b.to);
          return (
            <g
              key={b.label}
              className="cursor-pointer"
              opacity={dim ? 0.25 : 1}
              onClick={() => onFocus(focus && focus.from === b.from ? null : { from: b.from, to: b.to })}
            >
              {/* 当たり判定は柱より広く */}
              <rect x={cx - (unit * step) / 2} y={TOP} width={unit * step} height={COL_H} fill="transparent" />
              {b.parts.map((p, j) => {
                const y0 = y(acc);
                acc += p.n;
                const y1 = y(acc);
                const top = j === b.parts.length - 1;
                const h = Math.max(1, y0 - y1 - (j > 0 ? 2 : 0));
                const yy = y0 - (j > 0 ? 2 : 0) - h;
                const r = top ? Math.min(4, h, colW / 2) : 0;
                const d = `M${cx - colW / 2},${yy + h} V${yy + r} Q${cx - colW / 2},${yy} ${cx - colW / 2 + r},${yy} H${cx + colW / 2 - r} Q${cx + colW / 2},${yy} ${cx + colW / 2},${yy + r} V${yy + h} Z`;
                return (
                  <path
                    key={p.key}
                    d={d}
                    fill={color(p.key)}
                    onMouseMove={(e) => show(e, [`${b.label}年・${label(p.key)}：${p.n}本`, `この年の計 ${b.total}本`])}
                  />
                );
              })}
              {b.total ? (
                <text x={cx} y={y(b.total) - 5} textAnchor="middle" className="fill-ink2 text-[11px] tabular-nums">{b.total}</text>
              ) : null}
              {i % every === 0 || i === bins.length - 1 ? (
                <text x={cx} y={TOP + COL_H + 18} textAnchor="middle" className="fill-ink3 text-[11px] tabular-nums">{b.label}</text>
              ) : null}
            </g>
          );
        })}
        <line x1={PAD_L} x2={W - PAD_R} y1={y(0)} y2={y(0)} stroke="var(--ink3)" strokeWidth={1} />
      </svg>

      <h3 className="mt-5 mb-1 text-[0.86rem] font-semibold text-ink2">群ごとの年の幅</h3>
      <svg width={W} height={rowsH} role="img" aria-label="群ごとに、論文を出た年の位置に並べた帯" className="block">
        <text x={W - PAD_R + 8} y={12} className="fill-ink3 text-[11px]">新しい*</text>
        {spans.map((s, i) => {
          const cy = 32 + i * ROW;
          const ids = papers.filter((p) => p.year != null && groupOf(p.id) === s.key);
          const seen = new Map<number, number>();
          return (
            <g key={s.key}>
              <circle cx={10} cy={cy} r={4.5} fill={color(s.key)} />
              <text x={20} y={cy + 4} className="fill-ink text-[12px]">
                {(() => {
                  const t = byKey.get(s.key)?.short ?? label(s.key);
                  return t.length > 20 ? `${t.slice(0, 19)}…` : t;
                })()}
                <tspan className="fill-ink3 tabular-nums">　{s.n}本</tspan>
              </text>
              <line x1={x(s.first)} x2={x(s.last)} y1={cy} y2={cy} stroke="var(--ink3)" strokeWidth={1} />
              <line x1={x(s.median)} x2={x(s.median)} y1={cy - 9} y2={cy + 9} stroke="var(--ink2)" strokeWidth={1.5} />
              {ids.map((p) => {
                const k = seen.get(p.year!) ?? 0;
                seen.set(p.year!, k + 1);
                if (k >= STACK) return null;
                const dy = k === 0 ? 0 : (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 5;
                const dim = !inFocus(p.year!, p.year!);
                return (
                  <circle
                    key={p.id}
                    cx={x(p.year!)}
                    cy={cy + dy}
                    r={4}
                    fill={color(s.key)}
                    stroke="var(--surface)"
                    strokeWidth={2}
                    opacity={dim ? 0.25 : 1}
                    className="cursor-pointer"
                    onMouseMove={(e) => show(e, [`${paperById.get(p.id)?.label}`, `${(paperById.get(p.id)?.title ?? "").slice(0, 70)}`])}
                    onClick={() => onPick(p.id)}
                  />
                );
              })}
              {[...seen].filter(([, n]) => n > STACK).map(([yr, n]) => (
                <text key={yr} x={x(yr)} y={cy - 16} textAnchor="middle" className="fill-ink3 text-[10px] tabular-nums">+{n - STACK}</text>
              ))}
              <text x={W - PAD_R + 8} y={cy + 4} className="fill-ink2 text-[11px] tabular-nums">{Math.round(s.recent * 100)}%</text>
            </g>
          );
        })}
      </svg>
      <p className="mt-1 text-[0.78rem] text-ink3">
        縦の印は真ん中の年。*「新しい」は、いちばん新しい年から {RECENT_YEARS} 年以内に出た論文の割合。
        {noYear ? `年のわからない論文 ${noYear} 本は入れていません。` : ""}
        {step > 1 ? "年の幅が広いので、柱は 5 年ごとにまとめています。" : ""}
      </p>

      {tip ? (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 max-w-80 rounded-card-sm border border-border bg-surface px-2.5 py-1.5 text-[0.8rem] shadow-card-lg"
          style={{ left: Math.min(tip.x + 12, W - 300), top: tip.y + 12 }}
        >
          {tip.lines.map((l, i) => (
            <p key={i} className={i ? "text-ink2" : "font-semibold text-ink"}>{l}</p>
          ))}
        </div>
      ) : null}

      <details className="mt-3">
        <summary className="cursor-pointer text-[0.84rem] font-semibold">表で見る</summary>
        <div className="overflow-x-auto">
          <table className="mt-2 text-left text-[0.82rem] tabular-nums">
            <thead className="text-ink2">
              <tr>
                <th className="py-1 pr-3">年</th>
                {spans.map((s) => <th key={s.key} className="pr-3 text-right font-normal">{label(s.key)}</th>)}
                <th className="text-right">計</th>
              </tr>
            </thead>
            <tbody>
              {bins.filter((b) => b.total).map((b) => (
                <tr key={b.label} className="border-t border-border">
                  <td className="py-1 pr-3">{b.label}</td>
                  {spans.map((s) => <td key={s.key} className="pr-3 text-right">{b.parts.find((p) => p.key === s.key)?.n ?? ""}</td>)}
                  <td className="text-right font-semibold">{b.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

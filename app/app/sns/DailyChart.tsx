"use client";

// 日別の件数（日本時間）。観測していない日は棒を描かず、斜線の帯で「未観測」と示す（0 件とは分ける）。
// 観測の期間の端で、1 日の一部しか見ていない日は薄い棒にする

import type { DailyCount } from "@research-desk/sns/analysis/trends";
import { useState } from "react";
import { shortDay } from "./format";
import { useWidth } from "./useWidth";

const H = 180;
const PAD = { top: 12, right: 8, bottom: 24, left: 36 };

export function DailyChart({ daily, label = "日別の件数" }: { daily: DailyCount[]; label?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  if (!daily.length) return <p className="text-[0.88rem] text-ink2">観測した期間がありません。</p>;

  const innerW = Math.max(width - PAD.left - PAD.right, 50);
  const innerH = H - PAD.top - PAD.bottom;
  const max = Math.max(1, ...daily.map((d) => d.count ?? 0));
  const ticks = niceTicks(max);
  const step = innerW / daily.length;
  const gap = step > 6 ? 2 : step > 3 ? 1 : 0;
  const bw = Math.max(step - gap, 1);
  const y = (v: number) => PAD.top + innerH - (v / ticks[ticks.length - 1]) * innerH;
  const every = Math.max(1, Math.ceil(daily.length / Math.max(2, Math.floor(innerW / 56))));
  const observed = daily.filter((d) => d.count !== null).length;
  const total = daily.reduce((a, d) => a + (d.count ?? 0), 0);
  const h = hover === null ? null : daily[hover];

  return (
    <div ref={ref} className="relative">
      <svg width={width} height={H} role="img" aria-label={`${label}。${daily.length} 日のうち観測した日 ${observed} 日、計 ${total} 件`} className="block">
        <defs>
          <pattern id="unobserved" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="var(--surface2)" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--border)" strokeWidth="2" />
          </pattern>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={PAD.left + innerW} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={t === 0 ? 1 : 0.6} />
            <text x={PAD.left - 6} y={y(t) + 4} textAnchor="end" className="fill-ink3 text-[11px] tabular-nums">
              {t}
            </text>
          </g>
        ))}
        {daily.map((d, i) => {
          const x = PAD.left + i * step + gap / 2;
          if (d.count === null) return <rect key={d.date} x={x} y={PAD.top} width={bw} height={innerH} fill="url(#unobserved)" />;
          const top = y(d.count);
          return d.count > 0 ? (
            <rect key={d.date} x={x} y={top} width={bw} height={PAD.top + innerH - top} rx={Math.min(2, bw / 2)} fill="var(--c0)" fillOpacity={d.partial ? 0.4 : hover === i ? 1 : 0.85} />
          ) : null;
        })}
        {daily.map((d, i) =>
          i % every === 0 ? (
            <text key={d.date} x={PAD.left + i * step + step / 2} y={H - 6} textAnchor="middle" className="fill-ink3 text-[11px] tabular-nums">
              {shortDay(d.date)}
            </text>
          ) : null,
        )}
        {/* 当たり判定は棒より広く、1 日の幅いっぱいに取る */}
        {daily.map((d, i) => (
          <rect key={d.date} x={PAD.left + i * step} y={PAD.top} width={step} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
        ))}
      </svg>
      {h ? (
        <div
          className="pointer-events-none absolute top-0 z-10 rounded-md border border-border bg-surface px-2.5 py-1.5 text-[0.8rem] shadow-card-lg"
          style={{ left: Math.min(PAD.left + hover! * step + step + 6, width - 170) }}
        >
          <b className="tabular-nums">{h.date}</b>
          <span className="block">{h.count === null ? "観測していない日" : `${h.count} 件${h.partial ? "（1 日の一部だけ観測）" : ""}`}</span>
        </div>
      ) : null}
      <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[0.78rem] text-ink2">
        <span className="inline-flex items-center gap-1.5"><i className="inline-block size-2.5 rounded-sm" style={{ background: "var(--c0)" }} />観測した日の件数</span>
        <span className="inline-flex items-center gap-1.5"><i className="inline-block size-2.5 rounded-sm opacity-40" style={{ background: "var(--c0)" }} />1 日の一部だけ観測</span>
        {observed < daily.length ? (
          <span className="inline-flex items-center gap-1.5">
            <svg width="10" height="10" aria-hidden><rect width="10" height="10" fill="url(#unobserved)" stroke="var(--border)" /></svg>観測していない（0 件ではない）
          </span>
        ) : null}
      </p>
    </div>
  );
}

function niceTicks(max: number): number[] {
  const raw = Math.max(max / 4, 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) out.push(Math.round(v));
  return [...new Set(out)];
}

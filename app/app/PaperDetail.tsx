"use client";

import type { ReactNode } from "react";
import type { PaperStatus } from "@research-desk/papers/types";
import type { PaperView } from "@research-desk/papers/store/inbox";
import { PaperCardButton } from "./PaperCardButton";
import { useCategoryLabel } from "./CategoryLabels";
import { BADGE, FLAG_INFO, STATUS_LABEL, TIER_CLS, countryNames } from "./paper-view";

export type PaperAction = {
  /** キーボードショートカット。無いものはボタンだけ */
  key?: "1" | "2" | "3";
  label: string;
  /** 変更先の状態。null は状態を変えない（保留・メモだけ保存） */
  to: PaperStatus | null;
  tone: "primary" | "danger" | "secondary" | "text";
  /** 状態を変えない操作のあと次の論文へ進むか（保留は進む、メモ保存は留まる） */
  advance?: boolean;
};

/** 状態ごとに出す操作。未処理 → 採用／却下 → 読了 の流れで、次に取りうる手だけを出す */
export function actionsFor(status: PaperStatus): PaperAction[] {
  switch (status) {
    case "new":
      return [
        { key: "1", label: "採用", to: "queued", tone: "primary" },
        { key: "2", label: "却下", to: "rejected", tone: "danger" },
        { key: "3", label: "保留して次へ", to: null, tone: "text", advance: true },
      ];
    case "queued":
      return [
        { key: "1", label: "読了にする", to: "reviewed", tone: "primary" },
        { key: "2", label: "却下", to: "rejected", tone: "danger" },
        { key: "3", label: "未処理に戻す", to: "new", tone: "text" },
      ];
    case "reviewed":
      return [
        { key: "1", label: "採用に戻す", to: "queued", tone: "secondary" },
        { key: "3", label: "未処理に戻す", to: "new", tone: "text" },
      ];
    case "rejected":
      return [
        { key: "1", label: "採用", to: "queued", tone: "primary" },
        { key: "3", label: "未処理に戻す", to: "new", tone: "text" },
      ];
  }
}

const MEMO_ONLY: PaperAction = { label: "メモだけ保存", to: null, tone: "text", advance: false };

const TONE: Record<PaperAction["tone"], string> = {
  primary: "rounded-full border border-accent bg-accent px-6 font-bold text-white hover:bg-accent-hover",
  danger: "rounded-full border border-ink3 px-6 font-semibold text-ink2 hover:border-[#8c3b3b] hover:text-[#8c3b3b]",
  secondary: "rounded-full border border-ink3 px-6 font-semibold text-ink2 hover:border-accent hover:text-accent",
  text: "px-2 text-[0.84rem] text-ink3 hover:text-accent hover:underline",
};

export function PaperDetail({
  p,
  draft,
  onDraft,
  onAction,
  error,
}: {
  p: PaperView;
  draft: string;
  onDraft: (v: string) => void;
  onAction: (a: PaperAction) => void;
  error: string | null;
}) {
  const catLabel = useCategoryLabel();
  const status = STATUS_LABEL[p.status];
  const abstract = (p.abstract || "").trim();
  const abstractJa = (p.abstractJa || "").trim();
  const placeholder =
    p.status !== "new"
      ? "メモを追記する"
      : "メモ（そのまま memo に入ります）";

  return (
    <article className="rounded-card border border-border bg-surface p-5 shadow-card sm:p-6">
      <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
        <span className={`${BADGE} ${status.cls}`}>{status.label}</span>
        <span className={`${BADGE} bg-bg text-ink2`}>{catLabel(p.category)}</span>
        {p.recommended && <span className={`${BADGE} bg-[#e8f5e9] text-[#2e6b3e]`}>おすすめ</span>}
        <span className="ml-auto">
          <PaperCardButton paperId={p.id} />
        </span>
      </div>

      <h2 className="font-serif text-[1.3rem] leading-snug font-bold tracking-[-0.01em]">
        <a
          href={p.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-ink no-underline hover:text-accent hover:underline"
        >
          {p.title}
        </a>
      </h2>
      {p.authors && <p className="mt-1.5 text-[0.86rem] text-ink2">{p.authors}</p>}

      <div className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1 text-[0.8rem] text-ink2">
        <Meta k="年">{p.year ?? "—"}</Meta>
        <Meta k="掲載">{p.venue || "—"}</Meta>
        <Meta k="被引用">{p.citedByCount ?? "—"}</Meta>
        <Meta k="優先度">{p.priorityScore ?? "—"}</Meta>
        {p.fwci ? (
          <Meta k="分野平均比" title="FWCI（分野内の引用影響力。1.0 が平均）">
            {p.fwci.toFixed(1)}×
          </Meta>
        ) : null}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3.5 gap-y-1 text-[0.8rem] text-ink2">
        <Meta k="研究者" title="著者の所属機関の国。OpenAlex 由来で、未収録のプレプリントでは取得できません">
          {countryNames(p.countries) || "—"}
        </Meta>
      </div>

      <div className="mt-2.5 flex flex-wrap gap-1.5">
        <span
          title={p.venueVerdict.help}
          className={`inline-flex cursor-help items-baseline gap-[7px] rounded-full border px-[11px] py-[3px] text-[0.72rem] font-bold ${TIER_CLS[p.venueVerdict.tier]}`}
        >
          {p.venueVerdict.label}
          <span className="text-[0.68rem] font-normal opacity-85">{p.venueVerdict.reason}</span>
        </span>
        <Flags flags={p.qualityFlags} />
      </div>


      <div className="mt-5">
        <textarea
          value={draft}
          onChange={(e) => onDraft(e.target.value)}
          placeholder={placeholder}
          rows={3}
          className="w-full resize-y rounded-card border border-border bg-surface px-3.5 py-2.5 text-[0.92rem] leading-[1.6] text-ink outline-none focus:border-accent"
        />
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {actionsFor(p.status).map((a) => (
            <ActionButton key={a.label} a={a} onClick={() => onAction(a)} />
          ))}
          {p.status !== "new" && draft.trim() !== "" && (
            <ActionButton a={MEMO_ONLY} onClick={() => onAction(MEMO_ONLY)} />
          )}
        </div>
        {error && (
          <p role="alert" className="mt-2 text-[0.82rem] text-[#8c3b3b]">
            {error}
          </p>
        )}
      </div>

      {abstract && (
        <details open className="mt-5 rounded-card border border-border bg-surface2 px-4 py-3">
          <summary className="cursor-pointer text-[0.76rem] font-bold tracking-[0.06em] text-ink3">要旨（ABSTRACT）</summary>
          {abstractJa ? (
            <>
              <p className="mt-2 whitespace-pre-line text-[0.88rem] leading-[1.9] text-ink2">{abstractJa}</p>
              <p className="mt-3 border-t border-border pt-2 text-[0.7rem] font-bold tracking-[0.06em] text-ink3">
                原文（ENGLISH）
              </p>
              <p className="mt-1 text-[0.8rem] leading-[1.75] text-ink3">{abstract}</p>
            </>
          ) : (
            <p className="mt-2 text-[0.88rem] leading-[1.8] text-ink2">{abstract}</p>
          )}
        </details>
      )}

      {p.memo && (
        <section className="mt-4">
          <h3 className="mb-1 text-[0.76rem] font-bold text-ink3">これまでのメモ</h3>
          <p className="text-[0.88rem] leading-[1.7] whitespace-pre-wrap text-ink2">{p.memo}</p>
        </section>
      )}

      <div className="mt-4 flex flex-wrap gap-x-3 gap-y-1 border-t border-dashed border-border pt-3 text-[0.82rem]">
        <a className="font-semibold text-accent" href={p.url} target="_blank" rel="noopener noreferrer">
          原文リンク
        </a>
        {p.extra.map((e) => (
          <a key={e.url} className="font-semibold text-accent" href={e.url} target="_blank" rel="noopener noreferrer">
            {e.label}
          </a>
        ))}
      </div>
    </article>
  );
}

function ActionButton({ a, onClick }: { a: PaperAction; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`min-h-11 cursor-pointer transition-colors ${TONE[a.tone]}`}>
      {a.label}
      {a.key && <span className="ml-1.5 text-[0.74rem] opacity-55">{a.key}</span>}
    </button>
  );
}

function Meta({ k, title, children }: { k: string; title?: string; children: ReactNode }) {
  return (
    <span title={title}>
      <span className="mr-1 text-ink3">{k}</span>
      {children}
    </span>
  );
}

function Flags({ flags }: { flags: string[] }) {
  // preprint は「査読なし」バッジと同義なので二重に出さない
  return (
    <>
      {flags
        .filter((f) => f !== "preprint")
        .map((f) => {
          const info = FLAG_INFO[f];
          if (!info) {
            return (
              <span key={f} className={`${BADGE} bg-accent-soft text-accent`}>
                {f}
              </span>
            );
          }
          return (
            <span
              key={f}
              title={info.why}
              className={`${BADGE} cursor-help border-b border-dotted ${
                info.warn ? "bg-[#f6e9e5] text-[#8c3b3b]" : "bg-accent-soft text-accent"
              }`}
            >
              {info.label}
            </span>
          );
        })}
    </>
  );
}

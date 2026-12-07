"use client";

// コードブックに沿って、標本の投稿に 1 件ずつラベルを付ける画面。
// 判断材料は Jev と同じく、同じ前処理をした本文だけ（投稿者・日時・反応数・リンクは出さない）。Jev の答えも出さない。
// キーボード: 数字（はい／いいえは y・n も）で今の問いに答え、全部そろうと保存して次へ進む。← → で前後へ。
// 下書きがある投稿は答えが埋まった状態で開く。↑ ↓ で問いを選んで直し、Enter で確定する（下書きのまま自動では保存しない）

import type { CodebookQuestion } from "@research-desk/sns/classify/logic";
import { applyAnswer } from "@research-desk/sns/classify/logic";
import type { StaleReason } from "@research-desk/sns/classify/store";
import type { LabelItemState, LabelView } from "@research-desk/sns/classify/view";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { saveLabelAction } from "./actions";

const options = (q: CodebookQuestion): { id: string; label: string; criteria: string | null }[] =>
  q.type === "noul"
    ? [
        { id: "yes", label: "はい", criteria: q.criteria?.yes ?? null },
        { id: "no", label: "いいえ", criteria: q.criteria?.no ?? null },
      ]
    : Object.entries(q.options).map(([id, o]) => ({ id, label: o.label, criteria: o.criteria }));

const STALE: Record<StaleReason, string> = { v1: "古い形式から移したラベル", text: "本文が変わった", preprocess: "前処理が変わった", definition: "問いの定義が変わった" };
const PILL = "min-h-10 rounded-full border px-4 text-[0.84rem] font-semibold transition-colors";

export function LabelApp({ initial }: { initial: LabelView }) {
  const codebook = initial.codebook!;
  const { coder, view } = initial;
  const qids = Object.keys(codebook.questions);
  const [items, setItems] = useState(initial.items);
  const firstOpen = items.findIndex((i) => i.status !== "current");
  const [index, setIndex] = useState(firstOpen === -1 ? 0 : firstOpen);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [memo, setMemo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [coderDraft, setCoderDraft] = useState(coder);
  const [cursor, setCursor] = useState<string | null>(null);
  const busy = useRef(false);
  const questionRefs = useRef(new Map<string, HTMLElement>());

  const item: LabelItemState | null = items[index] ?? null;
  const done = useMemo(() => items.filter((i) => i.status === "current").length, [items]);
  // 下書きを開いている（まだ確定していない）か。確定するまで保存しない
  const fromDraft = item !== null && item.draft !== null;
  const complete = qids.every((q) => answers[q]);
  const active = cursor ?? qids.find((q) => !answers[q]) ?? (fromDraft ? qids[0] : null);

  // 投稿を移ったら、保存済みの答え（または下書き）を入れ直す
  useEffect(() => {
    setAnswers(item ? (item.draft ?? item.answers) : {});
    setCursor(null);
    setMemo(item?.memo ?? "");
    setError(null);
    window.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.ref]);

  useEffect(() => {
    if (active && Object.keys(answers).length > 0) questionRefs.current.get(active)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active, answers]);

  function nextOpen(from: number, list: LabelItemState[]): number {
    for (let d = 1; d <= list.length; d++) {
      const j = (from + d) % list.length;
      if (list[j].status !== "current") return j;
    }
    return Math.min(from + 1, list.length - 1);
  }

  async function save(next: Record<string, string>) {
    if (!item || busy.current) return;
    busy.current = true;
    try {
      const res = await saveLabelAction(codebook.id, coder, item.ref, next, memo, view, item.basis);
      if (!res.ok) {
        setError(`保存できませんでした（${res.error}）`);
        return;
      }
      const updated = res.item;
      const list = items.map((i) => (i.ref === updated.ref ? updated : i));
      setItems(list);
      if (Object.keys(next).length > 0) setIndex(nextOpen(index, list));
      else setAnswers({});
    } catch (e) {
      setError(`保存できませんでした（${(e as Error).message}）`);
    } finally {
      busy.current = false;
    }
  }

  function answer(qid: string, value: string) {
    const next = applyAnswer(codebook, answers, qid, value);
    setAnswers(next);
    if (fromDraft) {
      // 下書きの見直し中は、答えたら次の問いへ移るだけ。確定は Enter
      setCursor(qids[Math.min(qids.indexOf(qid) + 1, qids.length - 1)]);
      return;
    }
    if (qids.every((id) => next[id])) void save(next);
  }

  function moveCursor(delta: number) {
    const i = active ? qids.indexOf(active) : -1;
    setCursor(qids[Math.min(Math.max(i + delta, 0), qids.length - 1)]);
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight") setIndex((i) => Math.min(i + 1, items.length - 1));
      else if (e.key === "ArrowLeft") setIndex((i) => Math.max(i - 1, 0));
      else if (e.key === "Escape") setAnswers({});
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        moveCursor(e.key === "ArrowDown" ? 1 : -1);
      } else if (e.key === "Enter" && complete) {
        e.preventDefault();
        void save(answers);
      } else if (active) {
        const q = codebook.questions[active];
        const opts = options(q);
        const n = Number(e.key);
        let value: string | undefined;
        if (Number.isInteger(n) && n >= 1 && n <= opts.length) value = opts[n - 1].id;
        else if (q.type === "noul" && (e.key === "y" || e.key === "n")) value = e.key === "y" ? "yes" : "no";
        if (!value) return;
        e.preventDefault();
        answer(active, value);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  function href(params: { codebook?: string; coder?: string }) {
    const qs = new URLSearchParams({ codebook: params.codebook ?? codebook.id, coder: params.coder ?? coder });
    if (view.subset) qs.set("subset", view.subset);
    qs.set("drafts", view.drafts ? "on" : "off");
    return `/sns/label?${qs}`;
  }

  return (
    <div className="mx-auto max-w-[880px] px-5 pt-5 pb-10">
      <p className="text-[0.84rem]">
        <Link href="/sns" className="text-ink2 hover:text-accent">← SNS のデータセット</Link>
      </p>
      <header className="mt-2">
        <h1 className="font-serif text-[1.5rem] leading-tight font-bold">{codebook.title}</h1>
        <p className="mt-1 text-[0.86rem] text-ink2">本文だけを読んで、コードブックの定義に沿って答えます。投稿者・反応数と Jev の答えはこの画面に出しません。</p>
        <p className="mt-2 flex flex-wrap gap-2 text-[0.78rem] font-semibold">
          <span className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-ink2">v{codebook.version}</span>
          {view.subset ? <span className="rounded-full border border-accent px-2.5 py-0.5 text-accent">付け直しの一覧「{view.subset}」だけ</span> : null}
          <span className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-ink2">下書き：{view.drafts ? "出す" : "出さない"}</span>
        </p>
      </header>

      <div className="mt-4 flex flex-wrap items-center gap-2 border-b border-border pb-3 text-[0.82rem]">
        {initial.codebooks.length > 1 && (
          <select
            value={codebook.id}
            onChange={(e) => (window.location.href = href({ codebook: e.target.value }))}
            aria-label="コードブック"
            className="min-h-10 cursor-pointer rounded-full border border-border bg-surface px-3 font-semibold text-ink2 outline-none focus:border-accent"
          >
            {initial.codebooks.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        )}
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (/^[\w-]{1,40}$/.test(coderDraft) && coderDraft !== coder) window.location.href = href({ coder: coderDraft });
          }}
        >
          <label htmlFor="coder" className="font-semibold text-ink2">コーダー</label>
          <input id="coder" value={coderDraft} onChange={(e) => setCoderDraft(e.target.value)} className="min-h-10 w-28 rounded-full border border-border bg-surface px-3 outline-none focus:border-accent" />
        </form>
        <span className="ml-auto font-semibold text-ink2">
          付け終わり {done} / {items.length}
        </span>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-border" aria-hidden>
          <div className="h-full bg-accent transition-[width]" style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} />
        </div>
      </div>

      {item ? (
        <>
          <article className="mt-5 rounded-card border border-border bg-surface p-5 shadow-card">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[0.78rem] text-ink3">
              <span className="font-semibold">{index + 1} / {items.length}</span>
              {item.status === "current" && <span className="font-semibold text-accent">ラベル済み</span>}
              {item.status === "stale" && <span className="font-semibold text-warn-ink">付け直し（{item.staleReasons.map((r) => STALE[r]).join("・")}）</span>}
              {fromDraft && <span className="font-semibold text-ink2">下書きあり・未確定</span>}
            </div>
            <p className="mt-3 text-[1rem] leading-[1.9] break-words whitespace-pre-wrap">{item.text}</p>
          </article>

          {error && (
            <p role="alert" className="mt-3 rounded-card border border-red px-4 py-2.5 text-[0.84rem] text-red">
              {error}
            </p>
          )}

          {fromDraft && (
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-card border border-dashed border-accent bg-surface px-4 py-3 text-[0.84rem]">
              <p className="min-w-0 flex-1">
                <span className="font-bold">{initial.draftBy ?? "AI"} の下書き</span>
                を入れてあります。まだ保存されていません。合っていれば Enter、違う問いだけ ↑ ↓ で選んで直してから Enter。
              </p>
              <button type="button" disabled={!complete} onClick={() => void save(answers)} className={`${PILL} border-accent bg-accent text-white hover:bg-accent-hover disabled:opacity-50`}>
                確定して次へ（Enter）
              </button>
            </div>
          )}

          <div className="mt-4 flex flex-col gap-3">
            {qids.map((qid, qi) => {
              const q = codebook.questions[qid];
              const isActive = qid === active;
              return (
                <section
                  key={qid}
                  ref={(el) => {
                    if (el) questionRefs.current.set(qid, el);
                    else questionRefs.current.delete(qid);
                  }}
                  className={`rounded-card border bg-surface ${isActive ? "border-accent p-4" : "border-border px-4 py-2.5"}`}
                  aria-current={isActive ? "step" : undefined}
                >
                  <h2 className="text-[0.92rem] font-bold">
                    <span className="mr-2 text-ink3">Q{qi + 1}</span>
                    {q.label}
                  </h2>
                  {isActive && <p className="mt-1 text-[0.88rem] leading-[1.7]">{q.instructions}</p>}
                  <div className={`flex flex-wrap gap-2 ${isActive ? "mt-3" : "mt-1.5"}`}>
                    {options(q).map((o, oi) => {
                      const on = answers[qid] === o.id;
                      return (
                        <button
                          key={o.id}
                          type="button"
                          title={o.criteria ?? undefined}
                          aria-pressed={on}
                          onClick={() => answer(qid, o.id)}
                          className={`${PILL} ${on ? "border-accent bg-accent text-white" : "border-border text-ink2 hover:border-accent hover:text-accent"}`}
                        >
                          <span className={`mr-1.5 text-[0.72rem] ${on ? "text-white/80" : "text-ink3"}`}>{oi + 1}</span>
                          {o.label}
                        </button>
                      );
                    })}
                  </div>
                  {isActive && options(q).some((o) => o.criteria) && (
                    <dl className="mt-3 grid gap-x-3 gap-y-1 text-[0.78rem] text-ink3 sm:grid-cols-[auto_1fr]">
                      {options(q).map((o) => (
                        <div key={o.id} className="contents">
                          <dt className="font-semibold text-ink2">{o.label}</dt>
                          <dd>{o.criteria}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </section>
              );
            })}
          </div>

          <label className="mt-4 block text-[0.82rem] font-semibold text-ink2">
            メモ（迷った理由・定義の直し案。保存と一緒に残る）
            <textarea value={memo} onChange={(e) => setMemo(e.target.value)} rows={2} className="mt-1 block w-full rounded-card border border-border bg-surface p-3 text-[0.86rem] font-normal outline-none focus:border-accent" />
          </label>


          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setIndex((i) => Math.max(i - 1, 0))} className={`${PILL} border-border text-ink2 hover:border-accent`}>← 前へ</button>
            <button type="button" onClick={() => setIndex((i) => Math.min(i + 1, items.length - 1))} className={`${PILL} border-border text-ink2 hover:border-accent`}>飛ばす →</button>
            {item.status !== "none" && (
              <button type="button" onClick={() => void save({})} className="px-2 text-[0.82rem] text-ink3 hover:text-red hover:underline">
                この投稿のラベルを消す
              </button>
            )}
            <p className="ml-auto text-[0.76rem] text-ink3">数字で回答（はい／いいえは y・n も）· ↑ ↓ で問い · ← → で投稿 · Enter で確定 · Esc で答えを消す</p>
          </div>
        </>
      ) : null}
    </div>
  );
}

"use client";

import type { Direction, SnowballResult } from "@research-desk/papers/discover/snowball";
import { Check, GitFork, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { addSnowballAction, snowballAction } from "./actions";
import { BADGE, STATUS_LABEL } from "./paper-view";
import { Button } from "./ui/button";
import { Modal } from "./ui/dialog";
import { Segmented } from "./ui/segmented";

/**
 * 論文の詳細の「たどる」（docs/library-design.md §4）。
 * 起点の参考文献（この論文が引いている）か被引用（この論文を引いている）を OpenAlex で引き、選んだものを文献庫に入れる
 */
export function SnowballButton({ paperId, onAdded }: { paperId: string; onAdded: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<Direction>("references");
  const [result, setResult] = useState<SnowballResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [onlyNew, setOnlyNew] = useState(true);
  const [onlyFits, setOnlyFits] = useState(false);
  const [loading, startLoad] = useTransition();
  const [adding, startAdd] = useTransition();

  const load = (d: Direction, refresh = false) =>
    startLoad(async () => {
      setError(null);
      const r = await snowballAction(paperId, d, refresh);
      if (!r.ok) {
        setResult(null);
        setError(r.message);
        return;
      }
      setResult(r.value);
      setPicked(new Set());
    });

  useEffect(() => {
    if (open) load(direction);
    // 開いたとき・向きを変えたときだけ引く
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, direction]);

  const shown = useMemo(
    () => (result?.candidates ?? []).filter((c) => (!onlyNew || !c.have) && (!onlyFits || c.fits)),
    [result, onlyNew, onlyFits],
  );
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const selectable = shown.filter((c) => !c.have || c.have === "new" || c.have === "rejected");

  const add = () =>
    startAdd(async () => {
      const r = await addSnowballAction(paperId, direction, [...picked]);
      if (!r.ok) {
        toast.error(r.message);
        return;
      }
      toast.success(r.value, { duration: 6000 });
      setOpen(false);
      await onAdded();
    });

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)} title="参考文献・被引用をたどって、関係する論文を探す">
        <GitFork aria-hidden />
        たどる
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="参考文献・被引用をたどる"
        description="この論文が引いている文献（参考文献）と、この論文を引いている文献（被引用）から、読むものを選んで文献庫に入れます。入れた論文は、この論文と同じコレクションに入ります。"
      >
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Segmented
            label="たどる向き"
            value={direction}
            onValueChange={setDirection}
            options={[
              { value: "references", label: "参考文献" },
              { value: "citations", label: "被引用" },
            ]}
          />
          <Check2 label="手元に無いものだけ" on={onlyNew} onChange={setOnlyNew} />
          <Check2 label="テーマに合いそうなものだけ" on={onlyFits} onChange={setOnlyFits} />
          <button
            type="button"
            onClick={() => load(direction, true)}
            disabled={loading}
            className="ml-auto inline-flex cursor-pointer items-center gap-1 text-[0.78rem] text-ink3 hover:text-accent disabled:opacity-50"
            title="取り置き（7 日）を使わずに問い合わせ直す"
          >
            <RefreshCw aria-hidden className="size-3.5" />
            取り直す
          </button>
        </div>

        <div className="mt-3 min-h-40 flex-1 overflow-y-auto rounded-card border border-border">
          {loading ? (
            <p className="px-4 py-10 text-center text-[0.86rem] text-ink3">OpenAlex に問い合わせています…</p>
          ) : error ? (
            <p role="alert" className="px-4 py-10 text-center text-[0.86rem] text-danger">
              {error}
            </p>
          ) : result?.notFound ? (
            <p className="px-4 py-10 text-center text-[0.86rem] text-ink3">この論文は OpenAlex で見つかりませんでした（DOI があると見つかりやすくなります）。</p>
          ) : result ? (
            <>
              <p className="border-b border-border bg-surface2 px-3 py-1.5 text-[0.76rem] text-ink3">
                {direction === "references" ? "参考文献" : "被引用"} {result.total} 本
                {result.candidates.length < result.total ? `（${direction === "references" ? "先頭の" : "被引用の多い"} ${result.candidates.length} 本）` : ""}
                のうち {shown.length} 本を表示
              </p>
              {shown.length ? (
                <ul>
                  {shown.map((c) => {
                    const can = !c.have || c.have === "new" || c.have === "rejected";
                    const on = picked.has(c.paper.id);
                    return (
                      <li key={c.paper.id} className="flex items-start gap-2.5 border-b border-border px-3 py-2 last:border-b-0">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={on}
                          aria-label={`${c.paper.title} を選ぶ`}
                          disabled={!can}
                          onClick={() => toggle(c.paper.id)}
                          className={`mt-0.5 inline-flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded border disabled:cursor-default disabled:opacity-30 ${on ? "border-accent bg-accent text-on-accent" : "border-border"}`}
                        >
                          {on ? <Check aria-hidden className="size-3" /> : null}
                        </button>
                        <div className="min-w-0 flex-1">
                          <a href={c.paper.url} target="_blank" rel="noopener noreferrer" className="text-[0.88rem] leading-snug font-semibold text-ink hover:text-accent hover:underline">
                            {c.paper.title}
                          </a>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[0.76rem] text-ink3">
                            <span>{c.paper.year ?? "—"}</span>
                            {c.paper.venue ? <span className="max-w-64 truncate">{c.paper.venue}</span> : null}
                            <span>被引用 {c.paper.citedByCount ?? "—"}</span>
                            {c.fits ? <span className={`${BADGE} bg-success-bg text-success-ink`}>テーマに合いそう</span> : null}
                            {c.have ? <span className={`${BADGE} ${STATUS_LABEL[c.have].cls}`}>手元：{STATUS_LABEL[c.have].label}</span> : null}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="px-4 py-10 text-center text-[0.86rem] text-ink3">出せる論文がありません。上の絞り込みを外してみてください。</p>
              )}
            </>
          ) : null}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="cursor-pointer text-[0.8rem] font-semibold text-accent hover:underline disabled:opacity-40"
            disabled={!selectable.length}
            onClick={() => setPicked(new Set(selectable.filter((c) => c.fits).map((c) => c.paper.id)))}
          >
            テーマに合いそうなものを全部選ぶ
          </button>
          <span className="ml-auto text-[0.8rem] text-ink3">{picked.size} 本を選択</span>
          <Button variant="primary" onClick={add} disabled={!picked.size || adding}>
            文献庫に入れる
          </Button>
        </div>
      </Modal>
    </>
  );
}

function Check2({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[0.8rem] text-ink2">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="size-3.5 accent-[var(--color-accent)]" />
      {label}
    </label>
  );
}

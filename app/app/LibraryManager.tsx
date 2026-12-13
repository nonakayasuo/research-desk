"use client";

import type { Collection } from "@research-desk/papers/store/collections";
import { FolderCog, Trash2 } from "lucide-react";
import type { Follow } from "@research-desk/papers/store/follows";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { deleteCollectionAction, deleteTagAction, listFollowsAction, renameCollectionAction, renameTagAction, setFollowAction } from "./actions";
import { Button } from "./ui/button";
import { Modal } from "./ui/dialog";

/** コレクションとタグの名前を変える・消す（論文は消さない）。docs/library-design.md §3 */
export function LibraryManager({
  collections,
  tagCounts,
  collectionCounts,
  onChanged,
}: {
  collections: Collection[];
  tagCounts: [string, number][];
  collectionCounts: Record<string, number>;
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [follows, setFollows] = useState<Follow[] | null>(null);
  useEffect(() => {
    if (open) void listFollowsAction().then(setFollows);
  }, [open]);
  const run = (f: () => Promise<{ ok: true } | { ok: false; message: string }>, done: string) =>
    start(async () => {
      const r = await f();
      if (!r.ok) {
        toast.error(r.message);
        return;
      }
      toast.success(done);
      await onChanged();
    });

  return (
    <>
      <Button variant="text" size="md" onClick={() => setOpen(true)}>
        <FolderCog aria-hidden />
        整理
      </Button>
      <Modal open={open} onOpenChange={setOpen} title="コレクション・タグ・追いかけを整理する" description="名前を変えるか、消します。消しても論文は消えず、入れた記録・付けた記録だけが外れます。">
        <div className="mt-4 grid gap-5 overflow-y-auto">
          <section>
            <h3 className="mb-2 text-[0.84rem] font-bold text-ink2">コレクション</h3>
            {collections.length ? (
              <ul className="grid gap-1.5">
                {collections.map((c) => (
                  <Row
                    key={c.id}
                    name={c.name}
                    count={collectionCounts[c.id] ?? 0}
                    disabled={pending}
                    onRename={(to) => run(() => renameCollectionAction(c.id, to), `「${to}」にしました`)}
                    onDelete={() => run(() => deleteCollectionAction(c.id), `「${c.name}」を消しました`)}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-[0.82rem] text-ink3">まだありません。論文の詳細の「コレクション → 入れる」で作れます。</p>
            )}
          </section>
          <section>
            <h3 className="mb-2 text-[0.84rem] font-bold text-ink2">タグ</h3>
            {tagCounts.length ? (
              <ul className="grid gap-1.5">
                {tagCounts.map(([t, n]) => (
                  <Row
                    key={t}
                    name={t}
                    count={n}
                    disabled={pending}
                    onRename={(to) => run(() => renameTagAction(t, to), `「${to}」にしました`)}
                    onDelete={() => run(() => deleteTagAction(t), `タグ「${t}」を外しました`)}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-[0.82rem] text-ink3">まだありません。論文の詳細の「タグ」で付けられます。</p>
            )}
          </section>
          <section>
            <h3 className="mb-2 text-[0.84rem] font-bold text-ink2">追いかけている著者・掲載誌</h3>
            {follows?.length ? (
              <ul className="grid gap-1.5">
                {follows.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[0.86rem] text-ink">
                      {f.name}
                      <span className="ml-2 text-[0.74rem] text-ink3">
                        {f.kind === "author" ? "著者" : "掲載誌"}・{f.since} から
                      </span>
                    </span>
                    <Button
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const r = await setFollowAction({ kind: f.kind, id: f.id, name: f.name, category: f.category }, false);
                          if (!r.ok) {
                            toast.error(r.message);
                            return;
                          }
                          setFollows((xs) => xs?.filter((x) => x.id !== f.id) ?? null);
                          toast.success(`「${f.name}」を追いかけるのをやめました`);
                        })
                      }
                    >
                      やめる
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[0.82rem] text-ink3">{follows ? "まだありません。論文の詳細の「追いかける」で始められます。" : "読み込んでいます…"}</p>
            )}
          </section>
        </div>
      </Modal>
    </>
  );
}

function Row({ name, count, disabled, onRename, onDelete }: { name: string; count: number; disabled: boolean; onRename: (to: string) => void; onDelete: () => void }) {
  const [value, setValue] = useState(name);
  const [confirm, setConfirm] = useState(false);
  const changed = value.trim() !== "" && value.trim() !== name;
  return (
    <li className="flex flex-wrap items-center gap-2">
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && changed) onRename(value.trim());
        }}
        aria-label={`「${name}」の名前`}
        className="min-h-9 min-w-0 flex-1 rounded-card-sm border border-border bg-surface px-2.5 text-[0.86rem] text-ink outline-none focus:border-accent"
      />
      <span className="w-14 text-right text-[0.78rem] text-ink3 tabular-nums">{count} 本</span>
      <Button onClick={() => onRename(value.trim())} disabled={!changed || disabled}>
        名前を変える
      </Button>
      {confirm ? (
        <Button variant="danger" onClick={onDelete} disabled={disabled}>
          消す
        </Button>
      ) : (
        <Button onClick={() => setConfirm(true)} disabled={disabled} aria-label={`「${name}」を消す`}>
          <Trash2 aria-hidden />
        </Button>
      )}
    </li>
  );
}

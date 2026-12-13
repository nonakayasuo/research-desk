"use client";

import type { FollowTarget } from "@research-desk/papers/discover/follow";
import { BellPlus, BookOpen, Check, User } from "lucide-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import { toast } from "sonner";
import { followTargetsAction, setFollowAction } from "./actions";
import { Button } from "./ui/button";

/**
 * 論文の詳細の「追いかける」（docs/library-design.md §4）。
 * この論文の著者・掲載誌を選ぶと、毎週の収集でその新しい論文が候補（未処理）に届く
 */
export function FollowButton({ paperId, category }: { paperId: string; category: string }) {
  const [targets, setTargets] = useState<FollowTarget[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    setTargets(null);
    setMessage(null);
    const r = await followTargetsAction(paperId);
    if (!r.ok) {
      setMessage(r.message);
      return;
    }
    if (r.value.notFound) setMessage("この論文は OpenAlex で見つかりませんでした（DOI があると見つかりやすくなります）");
    setTargets(r.value.targets);
  };

  const toggle = async (t: FollowTarget) => {
    setBusy(t.id);
    const r = await setFollowAction({ kind: t.kind, id: t.id, name: t.name, category }, !t.following);
    setBusy(null);
    if (!r.ok) {
      toast.error(r.message);
      return;
    }
    setTargets((ts) => ts?.map((x) => (x.id === t.id ? { ...x, following: !x.following } : x)) ?? null);
    toast.success(t.following ? `「${t.name}」を追いかけるのをやめました` : `「${t.name}」を追いかけます。次の収集から新しい論文が届きます`);
  };

  return (
    <Popover.Root onOpenChange={(o) => o && void load()}>
      <Popover.Trigger asChild>
        <Button variant="secondary" title="この論文の著者・掲載誌の新しい論文を、毎週の候補に入れる">
          <BellPlus aria-hidden />
          追いかける
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={6}
          aria-label="著者・掲載誌を追いかける"
          className="z-50 w-[24rem] max-w-[calc(100vw-2rem)] rounded-card border border-border bg-surface p-3 shadow-card-lg outline-none data-[state=open]:animate-[rd-pop_140ms_ease-out]"
        >
          <p className="text-[0.78rem] leading-relaxed text-ink3">
            選んだ著者・掲載誌の新しい論文が、毎週の収集で「未処理」に届きます。著者の論文はテーマの判定で落としません。掲載誌の論文は、ほかの収集と同じ判定にかけます。
          </p>
          {message ? <p className="mt-2 text-[0.82rem] text-ink2">{message}</p> : null}
          {targets === null && !message ? (
            <p className="mt-3 text-[0.82rem] text-ink3">OpenAlex に問い合わせています…</p>
          ) : targets?.length ? (
            <ul className="mt-2 grid max-h-72 gap-0.5 overflow-y-auto">
              {targets.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={t.following}
                    disabled={busy === t.id}
                    onClick={() => void toggle(t)}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-card-sm px-2 py-1.5 text-left hover:bg-bg disabled:opacity-50"
                  >
                    <span className={`inline-flex size-4 shrink-0 items-center justify-center rounded border ${t.following ? "border-accent bg-accent text-on-accent" : "border-border"}`}>
                      {t.following ? <Check aria-hidden className="size-3" /> : null}
                    </span>
                    {t.kind === "author" ? <User aria-hidden className="size-3.5 shrink-0 text-ink3" /> : <BookOpen aria-hidden className="size-3.5 shrink-0 text-ink3" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.86rem] text-ink">{t.name}</span>
                      <span className="block truncate text-[0.72rem] text-ink3">
                        {t.kind === "author" ? "著者" : "掲載誌"}
                        {t.detail ? `・${t.detail}` : ""}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

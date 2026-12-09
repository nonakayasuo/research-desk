"use client";

import type { Collection, Shelf } from "@research-desk/papers/store/collections";
import { Check, FolderPlus, Plus, Tag, X } from "lucide-react";
import { Popover } from "radix-ui";
import { useId, useState } from "react";
import { toast } from "sonner";
import { createCollectionAction } from "./actions";
import { Button } from "./ui/button";

/**
 * 論文の詳細の「コレクション」と「タグ」（docs/library-design.md §3）。
 * 変えたらすぐ保存する（onChange）。コレクションはここで新しく作れる
 */
export function ShelfEditor({
  shelf,
  collections,
  allTags,
  onChange,
  onCollectionCreated,
}: {
  shelf: Shelf;
  collections: Collection[];
  allTags: string[];
  onChange: (next: Shelf) => void;
  onCollectionCreated: (c: Collection) => void;
}) {
  const [tag, setTag] = useState("");
  const listId = useId();
  const nameOf = (id: string) => collections.find((c) => c.id === id)?.name ?? id;

  const addTag = () => {
    const t = tag.replace(/\s+/g, " ").trim();
    if (!t) return;
    setTag("");
    if (shelf.tags.some((x) => x.toLowerCase() === t.toLowerCase())) return;
    onChange({ ...shelf, tags: [...shelf.tags, t] });
  };

  return (
    <div className="mt-3 grid gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[0.76rem] font-bold text-ink3">コレクション</span>
        {shelf.collections.map((id) => (
          <Chip key={id} label={nameOf(id)} onRemove={() => onChange({ ...shelf, collections: shelf.collections.filter((c) => c !== id) })} removeLabel={`${nameOf(id)}から出す`} />
        ))}
        <CollectionPicker
          selected={shelf.collections}
          collections={collections}
          onToggle={(id) =>
            onChange({ ...shelf, collections: shelf.collections.includes(id) ? shelf.collections.filter((c) => c !== id) : [...shelf.collections, id] })
          }
          onCreated={(c) => {
            onCollectionCreated(c);
            onChange({ ...shelf, collections: [...shelf.collections, c.id] });
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[0.76rem] font-bold text-ink3">タグ</span>
        {shelf.tags.map((t) => (
          <Chip key={t} label={t} icon onRemove={() => onChange({ ...shelf, tags: shelf.tags.filter((x) => x !== t) })} removeLabel={`タグ「${t}」を外す`} />
        ))}
        <input
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          onKeyDown={(e) => {
            // 日本語の変換を確定する Enter では足さない
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              addTag();
            }
          }}
          onBlur={addTag}
          list={listId}
          placeholder="タグを足す"
          aria-label="タグを足す"
          className="min-h-8 w-36 rounded-full border border-dashed border-border bg-surface px-3 text-[0.8rem] text-ink outline-none focus:border-accent"
        />
        <datalist id={listId}>
          {allTags
            .filter((t) => !shelf.tags.includes(t))
            .map((t) => (
              <option key={t} value={t} />
            ))}
        </datalist>
      </div>
    </div>
  );
}

function Chip({ label, onRemove, removeLabel, icon = false }: { label: string; onRemove: () => void; removeLabel: string; icon?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-bg py-0.5 pr-1 pl-2.5 text-[0.78rem] text-ink2">
      {icon ? <Tag aria-hidden className="size-3 text-ink3" /> : null}
      {label}
      <button type="button" onClick={onRemove} aria-label={removeLabel} className="inline-flex size-5 cursor-pointer items-center justify-center rounded-full text-ink3 hover:bg-surface hover:text-ink">
        <X aria-hidden className="size-3" />
      </button>
    </span>
  );
}

function CollectionPicker({
  selected,
  collections,
  onToggle,
  onCreated,
}: {
  selected: string[];
  collections: Collection[];
  onToggle: (id: string) => void;
  onCreated: (c: Collection) => void;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    const r = await createCollectionAction(name);
    setBusy(false);
    if (!r.ok) {
      toast.error(r.message);
      return;
    }
    setName("");
    onCreated(r.value);
  };
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full border border-dashed border-border px-3 text-[0.8rem] text-ink2 hover:border-accent hover:text-accent"
        >
          <FolderPlus aria-hidden className="size-3.5" />
          入れる
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          aria-label="コレクションに入れる"
          className="z-50 w-72 max-w-[calc(100vw-2rem)] rounded-card border border-border bg-surface p-2 shadow-card-lg outline-none data-[state=open]:animate-[rd-pop_140ms_ease-out]"
        >
          {collections.length ? (
            <ul className="grid max-h-64 gap-0.5 overflow-y-auto">
              {collections.map((c) => {
                const on = selected.includes(c.id);
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={on}
                      onClick={() => onToggle(c.id)}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-card-sm px-2.5 py-1.5 text-left text-[0.86rem] text-ink hover:bg-bg"
                    >
                      <span className={`inline-flex size-4 items-center justify-center rounded border ${on ? "border-accent bg-accent text-on-accent" : "border-border"}`}>
                        {on ? <Check aria-hidden className="size-3" /> : null}
                      </span>
                      {c.name}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-2.5 py-2 text-[0.8rem] text-ink3">まだコレクションがありません。下で作れます。</p>
          )}
          <div className="mt-1.5 flex gap-1.5 border-t border-border px-1 pt-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  void create();
                }
              }}
              placeholder="新しいコレクション"
              aria-label="新しいコレクションの名前"
              className="min-h-9 min-w-0 flex-1 rounded-card-sm border border-border bg-surface px-2.5 text-[0.84rem] text-ink outline-none focus:border-accent"
            />
            <Button onClick={() => void create()} disabled={!name.trim() || busy} aria-label="作って入れる">
              <Plus aria-hidden />
              作る
            </Button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

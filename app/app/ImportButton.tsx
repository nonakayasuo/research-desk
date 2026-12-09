"use client";

import type { Collection } from "@research-desk/papers/store/collections";
import { FileUp, Import } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { importPapersAction } from "./actions";
import { useCategoryLabel, useCategoryOrder } from "./CategoryLabels";
import { Button } from "./ui/button";
import { Modal } from "./ui/dialog";
import { FilterSelect } from "./ui/select";

/**
 * 文献庫に論文を足す（docs/library-design.md §3）。DOI・arXiv ID を貼るか、RIS・BibTeX のファイルを選ぶ。
 * 入れたものは最初から「採用」に入る。手元にあるもの（未処理・却下）は「採用」に移す
 */
export function ImportButton({ collections, onImported }: { collections: Collection[]; onImported: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const order = useCategoryOrder();
  const label = useCategoryLabel();
  const [category, setCategory] = useState(order[0] ?? "main");
  const [collection, setCollection] = useState("none");
  const [pending, start] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);

  const submit = () =>
    start(async () => {
      const payload = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
      const r = await importPapersAction({ ids, files: payload, category, collection: collection === "none" ? null : collection });
      if (!r.ok) {
        toast.error(r.message);
        return;
      }
      toast.success(r.message, { duration: 6000 });
      setIds("");
      setFiles([]);
      setOpen(false);
      await onImported();
    });

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Import aria-hidden />
        取り込む
      </Button>
      <Modal
        open={open}
        onOpenChange={(o) => !pending && setOpen(o)}
        title="文献庫に取り込む"
        description="DOI・arXiv ID を貼るか、Zotero・EndNote・Mendeley から書き出した RIS・BibTeX のファイルを選びます。入れた論文は「採用」に入ります。ファイルのキーワード（Zotero のタグ）はタグになります。"
      >
        <div className="mt-4 grid gap-4 overflow-y-auto">
          <label className="grid gap-1.5">
            <span className="text-[0.84rem] font-semibold text-ink2">DOI・arXiv ID（1 行に 1 つ。URL のままでも読めます）</span>
            <textarea
              value={ids}
              onChange={(e) => setIds(e.target.value)}
              rows={5}
              placeholder={"10.1126/science.aap9559\n2301.01234\nhttps://arxiv.org/abs/1706.03762"}
              className="w-full rounded-card-sm border border-border bg-surface px-3 py-2 font-mono text-[0.84rem] leading-[1.7] text-ink outline-none focus:border-accent"
            />
            <span className="text-[0.76rem] text-ink3">書誌は OpenAlex（arXiv の論文で見つからなければ arXiv）で埋めます。</span>
          </label>
          <div className="grid gap-1.5">
            <span className="text-[0.84rem] font-semibold text-ink2">RIS・BibTeX のファイル</span>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" onClick={() => fileInput.current?.click()}>
                <FileUp aria-hidden />
                ファイルを選ぶ
              </Button>
              <span className="text-[0.8rem] text-ink3">{files.length ? files.map((f) => f.name).join("、") : "選んでいません"}</span>
            </div>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept=".ris,.bib,.bibtex,.txt"
              className="sr-only"
              aria-label="RIS・BibTeX のファイル"
              onChange={(e) => setFiles([...(e.target.files ?? [])])}
            />
            <span className="text-[0.76rem] text-ink3">ファイルの論文は、ネットワークに出ずに読みます。被引用数などは、次の収集のときに埋まります。</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[0.84rem] text-ink2">入れる分類</span>
            <FilterSelect label="入れる分類" value={category} onValueChange={setCategory} options={order.map((c) => ({ value: c, label: label(c) }))} />
            {collections.length > 0 && (
              <>
                <span className="ml-2 text-[0.84rem] text-ink2">コレクション</span>
                <FilterSelect
                  label="入れるコレクション"
                  value={collection}
                  onValueChange={setCollection}
                  options={[{ value: "none", label: "入れない" }, ...collections.map((c) => ({ value: c.id, label: c.name }))]}
                />
              </>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setOpen(false)} disabled={pending}>
              やめる
            </Button>
            <Button variant="primary" onClick={submit} disabled={pending || (!ids.trim() && !files.length)} aria-busy={pending}>
              {pending ? "取り込み中" : "取り込む"}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

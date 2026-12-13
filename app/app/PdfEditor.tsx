"use client";

import type { PdfCandidate } from "@research-desk/papers/store/pdf";
import { ExternalLink, FileText, FolderSearch, Link2, X } from "lucide-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import { toast } from "sonner";
import { setPdfFolderAction, suggestPdfsAction } from "./actions";
import { Button } from "./ui/button";

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/**
 * 論文の詳細の「PDF」（docs/library-design.md §3）。
 * オープンアクセスの版へのリンクと、手元の PDF（場所だけ覚える。ファイルはコピーしない）
 */
export function PdfEditor({
  paperId,
  pdf,
  pdfFound,
  openPdf,
  pdfFolder,
  onLink,
  onFolderChange,
}: {
  paperId: string;
  pdf: string | null;
  pdfFound: boolean;
  openPdf: string | null;
  pdfFolder: string | null;
  /** 結び付ける（null で外す）。保存できたら true */
  onLink: (path: string | null) => Promise<boolean>;
  onFolderChange: (folder: string | null) => void;
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-[0.76rem] font-bold text-ink3">PDF</span>
      {pdf ? (
        <span
          title={pdf}
          className={`inline-flex items-center gap-1 rounded-full border py-0.5 pr-1 pl-2.5 text-[0.78rem] ${pdfFound ? "border-border bg-bg text-ink2" : "border-status-rejected-border bg-status-rejected-bg text-status-rejected-ink"}`}
        >
          <FileText aria-hidden className="size-3 shrink-0" />
          {pdfFound ? (
            <a href={`/pdf?id=${encodeURIComponent(paperId)}`} target="_blank" rel="noopener" className="max-w-64 truncate font-semibold text-accent hover:underline">
              {baseName(pdf)}
            </a>
          ) : (
            <span className="max-w-64 truncate">見つかりません：{baseName(pdf)}</span>
          )}
          <button
            type="button"
            onClick={() => void onLink(null)}
            aria-label="PDF の結び付けを外す"
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded-full text-ink3 hover:bg-surface hover:text-ink"
          >
            <X aria-hidden className="size-3" />
          </button>
        </span>
      ) : null}
      {!pdf || !pdfFound ? <LinkPicker paperId={paperId} pdfFolder={pdfFolder} onLink={onLink} onFolderChange={onFolderChange} /> : null}
      {openPdf ? (
        <a
          href={openPdf}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-8 items-center gap-1 rounded-full px-2 text-[0.8rem] font-semibold text-accent hover:underline"
          title="オープンアクセスで読める版（OpenAlex・arXiv）"
        >
          オープンアクセス版
          <ExternalLink aria-hidden className="size-3" />
        </a>
      ) : null}
    </div>
  );
}

function LinkPicker({
  paperId,
  pdfFolder,
  onLink,
  onFolderChange,
}: {
  paperId: string;
  pdfFolder: string | null;
  onLink: (path: string | null) => Promise<boolean>;
  onFolderChange: (folder: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [folderInput, setFolderInput] = useState(pdfFolder ?? "");
  const [editingFolder, setEditingFolder] = useState(false);
  const [candidates, setCandidates] = useState<PdfCandidate[] | null>(null);
  const [busy, setBusy] = useState(false);

  const search = async () => {
    setCandidates(null);
    const r = await suggestPdfsAction(paperId);
    if (!r.ok) {
      toast.error(r.message);
      setCandidates([]);
      return;
    }
    setCandidates(r.value.candidates);
  };

  const link = async (path: string) => {
    if (!path.trim() || busy) return;
    setBusy(true);
    const ok = await onLink(path);
    setBusy(false);
    if (ok) {
      setInput("");
      setOpen(false);
    }
  };

  const saveFolder = async () => {
    setBusy(true);
    const r = await setPdfFolderAction(folderInput.trim() || null);
    setBusy(false);
    if (!r.ok) {
      toast.error(r.message);
      return;
    }
    onFolderChange(r.value);
    setEditingFolder(false);
    if (r.value) void search();
    else setCandidates(null);
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setFolderInput(pdfFolder ?? "");
          setEditingFolder(!pdfFolder);
          if (pdfFolder) void search();
        }
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full border border-dashed border-border px-3 text-[0.8rem] text-ink2 hover:border-accent hover:text-accent"
        >
          <Link2 aria-hidden className="size-3.5" />
          手元の PDF を結び付ける
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          aria-label="手元の PDF を結び付ける"
          className="z-50 w-[26rem] max-w-[calc(100vw-2rem)] rounded-card border border-border bg-surface p-3 shadow-card-lg outline-none data-[state=open]:animate-[rd-pop_140ms_ease-out]"
        >
          <p className="text-[0.76rem] font-bold text-ink3">PDF を探すフォルダ</p>
          {editingFolder ? (
            <div className="mt-1.5 flex gap-1.5">
              <input
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void saveFolder();
                  }
                }}
                placeholder="例：~/Zotero/storage、~/Documents/論文"
                aria-label="PDF を探すフォルダ"
                className="min-h-9 min-w-0 flex-1 rounded-card-sm border border-border bg-surface px-2.5 text-[0.84rem] text-ink outline-none focus:border-accent"
              />
              <Button onClick={() => void saveFolder()} disabled={busy}>
                決める
              </Button>
            </div>
          ) : (
            <p className="mt-1 flex items-center gap-2 text-[0.8rem] text-ink2">
              <span className="min-w-0 flex-1 truncate" title={pdfFolder ?? ""}>
                {pdfFolder}
              </span>
              <button type="button" className="cursor-pointer text-[0.78rem] font-semibold text-accent hover:underline" onClick={() => setEditingFolder(true)}>
                変える
              </button>
            </p>
          )}

          {pdfFolder && !editingFolder ? (
            <div className="mt-2.5">
              <p className="flex items-center gap-1 text-[0.76rem] font-bold text-ink3">
                <FolderSearch aria-hidden className="size-3.5" />
                題名の合いそうな PDF
              </p>
              {candidates === null ? (
                <p className="mt-1.5 text-[0.8rem] text-ink3">探しています…</p>
              ) : candidates.length ? (
                <ul className="mt-1 grid max-h-56 gap-0.5 overflow-y-auto">
                  {candidates.map((c) => (
                    <li key={c.path}>
                      <button
                        type="button"
                        title={c.path}
                        onClick={() => void link(c.path)}
                        disabled={busy}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-card-sm px-2 py-1.5 text-left text-[0.82rem] text-ink hover:bg-bg"
                      >
                        <FileText aria-hidden className="size-3.5 shrink-0 text-ink3" />
                        <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1.5 text-[0.8rem] text-ink3">題名の合うファイルはありませんでした。下にファイルの場所を貼ってください。</p>
              )}
            </div>
          ) : null}

          <p className="mt-3 border-t border-border pt-2.5 text-[0.76rem] font-bold text-ink3">ファイルの場所を貼る</p>
          <div className="mt-1.5 flex gap-1.5">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  void link(input);
                }
              }}
              placeholder="/Users/…/paper.pdf"
              aria-label="PDF のファイルの場所"
              className="min-h-9 min-w-0 flex-1 rounded-card-sm border border-border bg-surface px-2.5 text-[0.84rem] text-ink outline-none focus:border-accent"
            />
            <Button onClick={() => void link(input)} disabled={!input.trim() || busy}>
              結び付ける
            </Button>
          </div>
          <p className="mt-1.5 text-[0.72rem] leading-relaxed text-ink3">
            Mac は Finder でファイルを選んで ⌥⌘C、Windows はエクスプローラーで Shift を押しながら右クリック →「パスのコピー」。ファイルはコピーせず、場所だけ覚えます。
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

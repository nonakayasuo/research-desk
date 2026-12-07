"use client";

import { useEffect, useRef, useState } from "react";
import type { CollectorSettings } from "@research-desk/papers/store/inbox";
import { previewPriorityAction, saveSettingsAction } from "./actions";
import { Button } from "./ui/button";
import { Modal } from "./ui/dialog";

export type Sheet = { title: string; lead: string; text: string };

/** 壁打ちの受け渡しを出して、Claude Code に貼るためにコピーさせる */
export function SheetModal({ sheet, onClose }: { sheet: Sheet | null; onClose: () => void }) {
  return (
    <Modal open={sheet !== null} onOpenChange={(o) => !o && onClose()} title={sheet?.title} description={sheet?.lead}>
      {sheet && <SheetBody sheet={sheet} onClose={onClose} />}
    </Modal>
  );
}

function SheetBody({ sheet, onClose }: { sheet: Sheet; onClose: () => void }) {
  const [copyLabel, setCopyLabel] = useState("コピー");
  const preRef = useRef<HTMLPreElement>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(sheet.text);
      setCopyLabel("コピーしました");
    } catch {
      // クリップボードが使えない環境では選択状態にして手動コピーさせる
      const pre = preRef.current;
      const sel = window.getSelection();
      if (pre && sel) {
        const r = document.createRange();
        r.selectNodeContents(pre);
        sel.removeAllRanges();
        sel.addRange(r);
      }
      setCopyLabel("選択しました。手動でコピーしてください");
    }
    setTimeout(() => setCopyLabel("コピー"), 1800);
  }

  return (
    <>
      <pre
        ref={preRef}
        className="mt-3.5 min-h-0 flex-1 overflow-auto rounded-card-sm border border-border bg-bg p-3.5 font-mono text-[0.78rem] leading-[1.65] break-words whitespace-pre-wrap"
      >
        {sheet.text}
      </pre>
      <div className="mt-3.5 flex gap-2.5">
        <Button variant="primary" size="lg" className="flex-1" onClick={() => void copy()}>
          {copyLabel}
        </Button>
        <Button size="lg" className="flex-1 font-bold" onClick={onClose}>
          閉じる
        </Button>
      </div>
    </>
  );
}

/** config.yaml の収集設定。優先度下限を動かすと、その設定で何件残るかを即時に出す */
export function SettingsPanel({
  initial,
  onSaved,
}: {
  initial: CollectorSettings;
  onSaved: (s: CollectorSettings) => void;
}) {
  const [rel, setRel] = useState(initial.min_relevance_score);
  const [per, setPer] = useState(initial.per_query);
  const [pri, setPri] = useState(initial.min_priority);
  const [preview, setPreview] = useState<{ kept: number; total: number } | null>(null);
  const [saveLabel, setSaveLabel] = useState("config.yaml に保存");

  useEffect(() => {
    let alive = true;
    previewPriorityAction(pri)
      .then((r) => {
        if (alive) setPreview(r);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [pri]);

  async function save() {
    onSaved(await saveSettingsAction({ min_relevance_score: rel, per_query: per, min_priority: pri }));
    setSaveLabel("保存しました");
    setTimeout(() => setSaveLabel("config.yaml に保存"), 1400);
  }

  return (
    <div>
      <h3 className="mb-3.5 text-[0.92rem] font-bold">収集設定</h3>
      <Slider label="関連性スコア下限" value={rel} onChange={setRel} min={0} max={10} step={1} />
      <Slider label="1クエリあたり取得上限" value={per} onChange={setPer} min={5} max={100} step={5} />
      <Slider label="推薦の優先度下限" value={pri} onChange={setPri} min={0} max={120} step={5} />
      <div className="-mt-1.5 rounded-lg bg-accent-soft px-2.5 py-1.5 text-[0.78rem] text-accent">
        {preview ? `この設定なら ${preview.kept} / ${preview.total} 件が残ります` : "—"}
      </div>
      <Button variant="primary" size="md" className="mt-3 w-full" onClick={() => void save()}>
        {saveLabel}
      </Button>
    </div>
  );
}

function Slider({
  label,
  value,
  onChange,
  min,
  max,
  step,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
}) {
  return (
    <label className="mb-3.5 block">
      <span className="flex justify-between text-[0.8rem] text-ink2">
        {label} <b className="text-ink">{value}</b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 w-full accent-accent"
      />
    </label>
  );
}

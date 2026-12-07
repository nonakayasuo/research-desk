"use client";

import { useEffect, useRef, useState } from "react";
import type { CollectorSettings } from "@research-desk/papers/store/inbox";
import { previewPriorityAction, saveSettingsAction } from "./actions";
import { Button } from "./ui/button";
import { Modal } from "./ui/dialog";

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

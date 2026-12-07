"use client";

import { useState } from "react";
import { ImageDown } from "lucide-react";
import { Button, buttonVariants } from "./ui/button";
import { cn } from "./ui/cn";
import { Modal } from "./ui/dialog";

type Lang = "ja" | "en";

/** 論文を1枚の画像にして、プレビュー・ダウンロード・コピーする */
export function PaperCardButton({ paperId }: { paperId: string }) {
  const [open, setOpen] = useState(false);
  // 開くたびに描き直させる（brief を書き直した直後でも古い画像を出さない）
  const [nonce, setNonce] = useState(0);

  return (
    <>
      <Button
        onClick={() => {
          setNonce(Date.now());
          setOpen(true);
        }}
      >
        <ImageDown aria-hidden />
        画像にする
      </Button>
      <Modal open={open} onOpenChange={setOpen} title="論文を画像にする" className="w-[min(960px,calc(100%-2rem))] max-h-[92vh] overflow-y-auto">
        {open && <CardModal paperId={paperId} nonce={nonce} onClose={() => setOpen(false)} />}
      </Modal>
    </>
  );
}

function CardModal({ paperId, nonce, onClose }: { paperId: string; nonce: number; onClose: () => void }) {
  const [lang, setLang] = useState<Lang>("ja");
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [copyLabel, setCopyLabel] = useState("画像をコピー");
  const src = `/card/${encodeURIComponent(paperId)}?lang=${lang}&v=${nonce}`;

  function switchLang(next: Lang) {
    if (next === lang) return;
    setLang(next);
    setLoaded(false);
    setFailed(false);
  }

  async function copy() {
    try {
      const blob = await (await fetch(src)).blob();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopyLabel("コピーしました");
    } catch {
      setCopyLabel("コピーできません。ダウンロードしてください");
    }
    setTimeout(() => setCopyLabel("画像をコピー"), 1800);
  }

  return (
    <div className="mt-3.5 flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-end gap-3">
        <div role="radiogroup" aria-label="画像の言語" className="flex rounded-full border border-border p-0.5">
          {(
            [
              ["ja", "日本語"],
              ["en", "English"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={lang === key}
              onClick={() => switchLang(key)}
              className={`min-h-9 cursor-pointer rounded-full px-4 text-[0.84rem] font-semibold transition-colors ${
                lang === key ? "bg-accent text-on-accent" : "text-ink2 hover:text-accent"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="relative aspect-video w-full max-w-full overflow-hidden rounded-card border border-border bg-bg">
        {!loaded && !failed && (
          <p className="absolute inset-0 grid place-items-center text-[0.86rem] text-ink3">画像を作っています…</p>
        )}
        {failed ? (
          <p className="absolute inset-0 grid place-items-center px-6 text-center text-[0.86rem] text-danger">
            画像を作れませんでした。初回は日本語フォントの取得にネット接続が必要です。
          </p>
        ) : (
          // next/image は使わない（毎回生成する PNG で、最適化の対象にしないため）
          <img
            key={src}
            src={src}
            alt="論文の要点をまとめた画像"
            className={`h-full w-full object-contain transition-opacity ${loaded ? "opacity-100" : "opacity-0"}`}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
        )}
      </div>

      {lang === "en" && (
        <p className="text-[0.78rem] text-ink3">
          英語版は、英語の要約がまだ無いため要旨の「目的の文」と「結果の文」から作っています。
        </p>
      )}

      <div className="flex flex-wrap gap-2.5">
        <a
          href={src}
          download={`${paperId}-${lang}.png`}
          className={cn(buttonVariants({ variant: "primary", size: "lg" }), "flex-1", !loaded && "pointer-events-none opacity-50")}
        >
          ダウンロード
        </a>
        <Button size="lg" className="flex-1 font-bold" disabled={!loaded} onClick={() => void copy()}>
          {copyLabel}
        </Button>
        <Button variant="text" size="lg" className="font-semibold" onClick={onClose}>
          閉じる
        </Button>
      </div>
    </div>
  );
}

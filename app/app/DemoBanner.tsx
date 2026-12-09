"use client";

import { useTransition } from "react";
import { Button } from "./ui/button";
import { endDemoAction } from "./welcome/actions";

/** 見本のデータを見ているあいだ、どの画面にも出す */
export function DemoBanner() {
  const [pending, start] = useTransition();
  return (
    <div role="status" className="border-b border-warn-border bg-warn-bg">
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2 text-[0.84rem] text-warn-ink">
        <span className="font-semibold">見本のデータを見ています。</span>
        <span>中身はすべて架空です。外への問い合わせはせず、自分のデータにも触りません。</span>
        <Button size="sm" className="ml-auto" onClick={() => start(() => endDemoAction())} disabled={pending}>
          見本を閉じる
        </Button>
      </div>
    </div>
  );
}

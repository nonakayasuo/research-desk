"use client";

import { CheckCircle2, Circle, FlaskConical, Play, Sprout } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "../ui/button";
import { cn } from "../ui/cn";
import { endDemoAction, markWelcomedAction, runFirstAction, startDemoAction } from "./actions";
import type { WelcomeStep } from "./state";

export function WelcomeApp({ steps, demo }: { steps: WelcomeStep[]; demo: boolean }) {
  const [pending, start] = useTransition();
  const router = useRouter();

  const runFirst = () =>
    start(async () => {
      const r = await runFirstAction();
      (r.ok ? toast.success : toast.error)(r.message, { id: "first-run" });
      if (r.ok) router.push("/jobs");
    });

  return (
    <div className="mt-6 grid gap-6">
      <div className="grid gap-4 md:grid-cols-2">
        <section className="flex flex-col rounded-card border border-border bg-surface p-5">
          <FlaskConical className="size-6 text-accent" aria-hidden />
          <h2 className="mt-2 font-serif text-[1.15rem] font-bold">見本のデータで試す</h2>
          <p className="mt-1 flex-1 text-[0.86rem] leading-[1.75] text-ink2">
            架空の論文・ニュース・SNS の投稿が入った見本を開きます。鍵も設定もいりません。見本を見ているあいだは、外への問い合わせをせず、自分のデータにも触りません。
          </p>
          <div className="mt-4">
            {demo ? (
              <Button size="md" onClick={() => start(() => endDemoAction())} disabled={pending}>
                見本を閉じる
              </Button>
            ) : (
              <Button variant="primary" size="md" onClick={() => start(() => startDemoAction())} disabled={pending}>
                見本を開く
              </Button>
            )}
          </div>
        </section>
        <section className="flex flex-col rounded-card border border-border bg-surface p-5">
          <Sprout className="size-6 text-accent" aria-hidden />
          <h2 className="mt-2 font-serif text-[1.15rem] font-bold">自分のテーマで始める</h2>
          <p className="mt-1 flex-1 text-[0.86rem] leading-[1.75] text-ink2">
            下の手順で、研究テーマを書き、最初の候補を集めます。どの手順も、あとから「設定」と「仕事」で直せます。
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" size="md" onClick={runFirst} disabled={pending || demo}>
              <Play aria-hidden />
              最初の候補を集める
            </Button>
            <Button size="md" onClick={() => start(async () => {
              await markWelcomedAction();
              router.push("/");
            })} disabled={pending || demo}>
              案内を閉じる
            </Button>
          </div>
          {demo ? <p className="mt-2 text-[0.8rem] text-ink3">見本を閉じてから始めてください。</p> : null}
        </section>
      </div>

      <section aria-labelledby="steps" className="rounded-card border border-border bg-surface p-5">
        <h2 id="steps" className="font-serif text-[1.15rem] font-bold">
          自分のテーマで始める手順
        </h2>
        <ol className="mt-3 grid gap-3">
          {steps.map((s, i) => (
            <li key={s.key} className="flex gap-3 rounded-card-sm border border-border bg-bg p-4">
              {s.done ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-accent" aria-label="済み" /> : <Circle className="mt-0.5 size-5 shrink-0 text-ink3" aria-label="まだ" />}
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {i + 1}. {s.title}
                  {s.optional ? <span className="ml-2 text-[0.78rem] font-normal text-ink3">任意</span> : null}
                </p>
                <p className={cn("mt-0.5 text-[0.84rem] break-words", s.done ? "text-ink2" : "text-ink3")}>{s.status}</p>
              </div>
              <Button asChild size="sm" className="self-center">
                <Link href={s.href}>{s.linkLabel}</Link>
              </Button>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

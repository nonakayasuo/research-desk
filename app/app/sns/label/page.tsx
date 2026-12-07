import { labelView } from "@research-desk/sns/classify/view";
import { LabelApp } from "./LabelApp";

// CLI で標本を足したら再ビルドなしで反映したいので、毎回読み直す
export const dynamic = "force-dynamic";

export default async function LabelPage({ searchParams }: { searchParams: Promise<{ codebook?: string; coder?: string; subset?: string; drafts?: string }> }) {
  const view = labelView(await searchParams);
  if (!view.codebook || view.notice) {
    return (
      <main className="mx-auto max-w-[880px] px-5 py-10">
        <h1 className="font-serif text-[1.5rem] font-bold">ラベル付け</h1>
        <p className="mt-3 text-[0.9rem] text-ink2">{view.notice}</p>
      </main>
    );
  }
  // Jev の答えはここで読まない。先入観なしに付けるため、画面には一切渡さない
  return <LabelApp key={`${view.codebook.id}:${view.coder}:${view.view.subset}:${view.view.drafts}`} initial={view} />;
}

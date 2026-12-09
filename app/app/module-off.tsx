import Link from "next/link";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/empty-state";

/** 切っている追加の機能の画面を開いたとき（docs/library-design.md §2） */
export function ModuleOff({ name, what }: { name: string; what: string }) {
  return (
    <main className="mx-auto max-w-[1280px] px-5 pt-8 pb-10">
      <EmptyState
        title={`${name}の機能は切っています`}
        actions={
          <Button asChild variant="primary" size="md">
            <Link href="/settings?tab=modules">設定の「機能」で入れる</Link>
          </Button>
        }
      >
        {what}
      </EmptyState>
    </main>
  );
}

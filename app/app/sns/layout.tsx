import { loadModules } from "@research-desk/shared";
import { ModuleOff } from "../module-off";

export const dynamic = "force-dynamic";

export default function SnsLayout({ children }: { children: React.ReactNode }) {
  if (!loadModules().sns) return <ModuleOff name="SNS" what="Bluesky などの投稿を集め、広がり方（だれがだれに反応したか・日ごとの件数）を分析する機能です。計算社会科学の研究向けの追加の機能です。" />;
  return children;
}

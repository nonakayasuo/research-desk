import { loadModules } from "@research-desk/shared";
import { ModuleOff } from "../module-off";

// 切っているときに設定から入れ直したら、次に開いたときから出す
export const dynamic = "force-dynamic";

export default function NewsLayout({ children }: { children: React.ReactNode }) {
  if (!loadModules().news) return <ModuleOff name="ニュース" what="Google ニュースと媒体の RSS から、研究テーマに合う記事を集めて、論文と同じように選べる機能です。" />;
  return children;
}

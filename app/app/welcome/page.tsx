import { isDemo } from "@research-desk/shared";
import { PageHeader } from "../ui/page-header";
import { welcomeSteps } from "./state";
import { WelcomeApp } from "./WelcomeApp";

// 手順の済み・未済は設定とデータから毎回読む
export const dynamic = "force-dynamic";

export default function WelcomePage() {
  return (
    <main className="mx-auto max-w-[1080px] px-5 pb-16">
      <PageHeader
        section="welcome"
        title="research desk へようこそ"
        lead="研究テーマに合う論文を毎週集め、読みたいものを選んで文献庫に溜め、論文どうしのつながりを分析する道具です。集めたデータはこのパソコンの中に置きます。"
      />
      <WelcomeApp steps={welcomeSteps()} demo={isDemo()} />
    </main>
  );
}

import type { Metadata } from "next";
import { DM_Sans, Source_Serif_4 } from "next/font/google";
import { CategoryLabelsProvider } from "./CategoryLabels";
import { loadCategoryInfo } from "./categories";
import { isDemo, loadModules } from "@research-desk/shared";
import { CommandPalette } from "./command/CommandPalette";
import { DemoBanner } from "./DemoBanner";
import { ResearchTabs } from "./ResearchTabs";
import { Providers } from "./ui/Providers";
import { THEME_SCRIPT } from "./ui/theme-toggle";
import "./globals.css";

const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["400", "600", "700"],
  variable: "--font-dm-sans",
  display: "swap",
});

const sourceSerif = Source_Serif_4({
  subsets: ["latin"],
  weight: ["500", "700"],
  variable: "--font-source-serif",
  display: "swap",
});

// 分類名（papers.yaml）の変更を再起動なしで反映するため毎リクエスト読む
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "research desk",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja" className={`${dmSans.variable} ${sourceSerif.variable}`} suppressHydrationWarning>
      <head>
        {/* 夜の配色を最初の描画より前に決める（白く光らせない）。html の class が変わるので suppressHydrationWarning を付けている */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      {/* 配色は body に付ける。選択肢・窓・通知は body 直下に出る（Portal）ので、div に付けると色が外れる */}
      <body className="theme-papers min-h-screen bg-bg text-ink">
        <Providers>
          {isDemo() ? <DemoBanner /> : null}
          <ResearchTabs modules={loadModules()} />
          <CategoryLabelsProvider value={loadCategoryInfo()}>
            {children}
            <CommandPalette modules={loadModules()} />
          </CategoryLabelsProvider>
        </Providers>
      </body>
    </html>
  );
}

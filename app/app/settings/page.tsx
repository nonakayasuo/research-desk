import { PageHeader } from "../ui/page-header";
import { settingsView } from "./view";
import { SettingsApp, type SettingsTab } from "./SettingsApp";

// .env と設定ファイルは画面の外でも変わるので、毎リクエスト読む
export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const initialTab: SettingsTab = tab === "theme" || tab === "data" || tab === "modules" ? tab : "keys";
  return (
    <main className="mx-auto max-w-[1280px] px-5 pb-24">
      <PageHeader
        section="settings"
        title="設定"
        lead="鍵・研究テーマ・機能・データの置き場所を、ここで直せます。書き込む先は今までと同じ .env と設定ファイル（config/）なので、手で直してもかまいません。"
      />
      <SettingsApp initial={settingsView()} initialTab={initialTab} />
    </main>
  );
}

// サーバーの起動時に一度だけ呼ばれる。決まった時刻の仕事を回し始める（docs/gui-design.md §2.2）。
// Node の部品（child_process）を使うので、Node で動くときだけ読み込む（この書き方でないと Edge 向けにも束ねられてしまう）
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // 見本のデータ（examples/demo の写し）に切り替えられるのは、画面のサーバーだけ
    process.env.RESEARCH_DESK_DEMO_AWARE = "1";
    const { startScheduler } = await import("@research-desk/jobs/launch");
    startScheduler();
  }
}

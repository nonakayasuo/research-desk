import { jobsView } from "@research-desk/jobs/launch";
import { PageHeader } from "../ui/page-header";
import { JobsApp } from "./JobsApp";

// 仕事の状態は動いているあいだに変わるので、毎リクエスト読む
export const dynamic = "force-dynamic";

export default function JobsPage() {
  return (
    <main className="mx-auto max-w-[1280px] px-5 pb-16">
      <PageHeader
        section="jobs"
        title="仕事"
        lead="収集や保守を、ボタンで動かしたり、決まった時刻に動かしたりします。決まった時刻の仕事は、この画面のサーバーが動いているあいだに動きます（パソコンが寝ていて逃した回は、次に起きたときに一度だけ動きます）。"
      />
      <JobsApp initial={jobsView()} />
    </main>
  );
}

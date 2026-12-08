"use client";

import type { JobView } from "@research-desk/jobs/launch";
import type { RunRecord } from "@research-desk/jobs/state";
import { LoaderCircle, Play } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "../ui/button";
import { cn } from "../ui/cn";
import { Segmented } from "../ui/segmented";
import { FilterSelect } from "../ui/select";
import { getJobsAction, getLogAction, runJobAction, saveScheduleAction } from "./actions";

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const TRIGGER: Record<RunRecord["trigger"], string> = { manual: "手で", schedule: "予定", launchd: "launchd" };
const STATUS: Record<RunRecord["status"], { label: string; cls: string }> = {
  running: { label: "動いています", cls: "border-accent bg-accent-soft text-accent" },
  success: { label: "成功", cls: "border-border bg-surface2 text-ink2" },
  failed: { label: "失敗", cls: "border-danger text-danger" },
  interrupted: { label: "中断", cls: "border-warn-border bg-warn-bg text-warn-ink" },
};

function fmt(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("ja-JP", { month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit" });
}

function StatusChip({ status }: { status: RunRecord["status"] }) {
  const s = STATUS[status];
  return <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.74rem] font-semibold", s.cls)}>{s.label}</span>;
}

export function JobsApp({ initial }: { initial: JobView[] }) {
  const [jobs, setJobs] = useState(initial);
  const anyRunning = jobs.some((j) => j.running);

  // 動いているあいだは 2 秒ごと、それ以外は 15 秒ごとに読み直す
  useEffect(() => {
    let stop = false;
    const t = setTimeout(
      async () => {
        try {
          const next = await getJobsAction();
          if (!stop) setJobs(next);
        } catch {
          // 次の回にまた読む
        }
      },
      anyRunning ? 2000 : 15000,
    );
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [jobs, anyRunning]);

  const reload = async () => setJobs(await getJobsAction());

  return (
    <div className="mt-6 grid gap-5">
      {jobs.map((j) => (
        <JobCard key={j.id} job={j} onChanged={reload} />
      ))}
    </div>
  );
}

function JobCard({ job, onChanged }: { job: JobView; onChanged: () => Promise<void> }) {
  const [pending, start] = useTransition();
  const last = job.last;

  const run = () =>
    start(async () => {
      const r = await runJobAction(job.id);
      if (r.ok) toast.success(r.message, { id: `job-${job.id}` });
      else toast.error(r.message, { id: `job-${job.id}` });
      // 起動してから記録が書かれるまで少しかかる
      setTimeout(() => void onChanged(), 800);
    });

  return (
    <section aria-labelledby={`job-${job.id}`} className="rounded-card border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="mr-auto min-w-0 max-w-[68ch]">
          <h2 id={`job-${job.id}`} className="flex flex-wrap items-center gap-2 font-serif text-[1.2rem] font-bold">
            {job.label}
            {job.running ? <StatusChip status="running" /> : null}
          </h2>
          <p className="mt-1 text-[0.86rem] leading-[1.75] text-ink2">{job.description}</p>
        </div>
        <Button variant="primary" size="md" onClick={run} disabled={pending || job.running}>
          {job.running || pending ? <LoaderCircle className="animate-spin" aria-hidden /> : <Play aria-hidden />}
          {job.running ? "動いています" : "今すぐ動かす"}
        </Button>
      </div>

      <dl className="mt-4 grid gap-x-6 gap-y-2 text-[0.86rem] sm:grid-cols-[8em_1fr]">
        <dt className="text-ink3">最後に動いた</dt>
        <dd>
          {last ? (
            <span className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums">{fmt(last.startedAt)}</span>
              <span className="text-ink3">（{TRIGGER[last.trigger]}）</span>
              {last.status !== "running" ? <StatusChip status={last.status} /> : null}
            </span>
          ) : (
            <span className="text-ink3">まだ動かしていません</span>
          )}
        </dd>
        {last?.summary ? (
          <>
            <dt className="text-ink3">結果</dt>
            <dd className={cn("break-words", last.status === "failed" ? "text-danger" : "text-ink")}>{last.summary}</dd>
          </>
        ) : null}
      </dl>

      <ScheduleForm job={job} onSaved={onChanged} />
      <History job={job} />
    </section>
  );
}

function ScheduleForm({ job, onSaved }: { job: JobView; onSaved: () => Promise<void> }) {
  const s = job.schedule;
  const hm = (h: number, m: number) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  const [enabled, setEnabled] = useState(s.enabled);
  const [weekday, setWeekday] = useState(String(s.weekday ?? 0));
  const [time, setTime] = useState(hm(s.hour, s.minute));
  const [pending, start] = useTransition();
  const dirty = enabled !== s.enabled || time !== hm(s.hour, s.minute) || (job.every === "weekly" && weekday !== String(s.weekday ?? 0));

  const save = () =>
    start(async () => {
      const [hour, minute] = time.split(":").map(Number);
      const r = await saveScheduleAction(job.id, { enabled, weekday: Number(weekday), hour, minute });
      if (r.ok) toast.success(r.message, { id: `sched-${job.id}` });
      else toast.error(r.message, { id: `sched-${job.id}` });
      await onSaved();
    });

  return (
    <div className="mt-5 border-t border-border pt-4">
      <h3 className="text-[0.84rem] font-semibold text-ink2">決まった時刻に動かす</h3>
      <div className="mt-2 flex flex-wrap items-center gap-2.5">
        <Segmented
          label={`${job.label}の予定`}
          value={enabled ? "on" : "off"}
          onValueChange={(v) => setEnabled(v === "on")}
          options={[
            { value: "off", label: "動かさない" },
            { value: "on", label: "動かす" },
          ]}
        />
        {job.every === "weekly" ? (
          <FilterSelect label="曜日" prefix="毎週" value={weekday} onValueChange={setWeekday} options={WEEKDAYS.map((d, i) => ({ value: String(i), label: `${d}曜` }))} />
        ) : (
          <span className="text-[0.86rem] text-ink2">毎日</span>
        )}
        <label className="inline-flex items-center gap-1.5 text-[0.86rem] text-ink2">
          <span className="sr-only">時刻</span>
          <input
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="min-h-10 rounded-full border border-border bg-surface px-3 tabular-nums text-ink outline-none focus:border-accent"
          />
        </label>
        <Button size="md" onClick={save} disabled={!dirty || pending || !/^\d{2}:\d{2}$/.test(time)}>
          保存
        </Button>
      </div>
      {job.launchd ? (
        <p className="mt-2 text-[0.8rem] leading-[1.7] text-ink3">
          launchd（<code>bun run schedule:install</code>）にも登録されています。両方で動かしても、同じ仕事は同時に一つだけ動きます。どちらかに絞るなら、launchd は <code>bun run schedule:uninstall</code> で外せます。
        </p>
      ) : null}
    </div>
  );
}

function History({ job }: { job: JobView }) {
  const [open, setOpen] = useState<string | null>(null);
  const [log, setLog] = useState<string | null>(null);
  if (job.history.length === 0) return null;

  const show = async (runId: string) => {
    if (open === runId) {
      setOpen(null);
      return;
    }
    setOpen(runId);
    setLog(null);
    setLog((await getLogAction(job.id, runId)) ?? "ログが見つかりません（古いログは消しています）");
  };

  return (
    <details className="mt-4 border-t border-border pt-3">
      <summary className="cursor-pointer text-[0.84rem] font-semibold text-ink2 hover:text-accent">これまでの記録（{job.history.length}）</summary>
      <ul className="mt-2 grid gap-1.5">
        {job.history.map((r) => (
          <li key={r.runId} className="text-[0.84rem]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums">{fmt(r.startedAt)}</span>
              <span className="text-ink3">（{TRIGGER[r.trigger]}）</span>
              <StatusChip status={r.status} />
              <span className="min-w-0 flex-1 truncate text-ink2">{r.summary}</span>
              <Button variant="text" onClick={() => void show(r.runId)} aria-expanded={open === r.runId}>
                {open === r.runId ? "ログを閉じる" : "ログ"}
              </Button>
            </div>
            {open === r.runId ? (
              <pre className="mt-1.5 max-h-80 overflow-auto rounded-card-sm border border-border bg-bg p-3 font-mono text-[0.76rem] leading-[1.6] whitespace-pre-wrap text-ink2">
                {log ?? "読み込んでいます…"}
              </pre>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

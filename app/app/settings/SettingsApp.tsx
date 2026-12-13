"use client";

import type { DataDirView } from "@research-desk/settings/data-dir";
import type { CategoryForm, NewsQueryForm, PaperQueryForm, PaperSourceId, ThemeForm } from "@research-desk/settings/theme";
import type { Modules } from "@research-desk/shared";
import { ExternalLink, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "../ui/button";
import { cn } from "../ui/cn";
import { Segmented } from "../ui/segmented";
import { FilterSelect } from "../ui/select";
import { clearKeysAction, getSettingsAction, saveDataDirAction, saveKeysAction, saveModulesAction, saveThemeAction, testKeysAction } from "./actions";
import type { ServiceView, SettingsView } from "./view";

export type SettingsTab = "keys" | "theme" | "modules" | "data";

const inputCls = "min-h-10 w-full rounded-card-sm border border-border bg-surface px-3 text-[0.88rem] text-ink outline-none focus:border-accent disabled:opacity-60";
const areaCls = "w-full rounded-card-sm border border-border bg-surface px-3 py-2 text-[0.86rem] leading-[1.7] text-ink outline-none focus:border-accent";

export function SettingsApp({ initial, initialTab }: { initial: SettingsView; initialTab: SettingsTab }) {
  const [view, setView] = useState(initial);
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const reload = async () => setView(await getSettingsAction());

  const changeTab = (t: SettingsTab) => {
    setTab(t);
    // 開き直しても同じタブに戻れるように
    window.history.replaceState(null, "", t === "keys" ? "/settings" : `/settings?tab=${t}`);
  };

  return (
    <div className="mt-6">
      <Segmented<SettingsTab>
        label="設定の種類"
        value={tab}
        onValueChange={changeTab}
        options={[
          { value: "keys", label: "鍵" },
          { value: "theme", label: "研究テーマ" },
          { value: "modules", label: "機能" },
          { value: "data", label: "データの置き場所" },
        ]}
      />
      <div className="mt-5">
        {tab === "keys" ? <KeysPanel services={view.services} onChanged={reload} /> : null}
        {tab === "theme" ? (
          view.theme.ok ? (
            <ThemePanel initial={view.theme.form} modules={view.modules} />
          ) : (
            <p className="rounded-card border border-danger p-4 text-[0.88rem] text-danger">研究テーマの設定を読めませんでした：{view.theme.error}</p>
          )
        ) : null}
        {tab === "modules" ? <ModulesPanel initial={view.modules} onChanged={reload} /> : null}
        {tab === "data" ? <DataDirPanel view={view.dataDir} onChanged={reload} /> : null}
      </div>
    </div>
  );
}

/* ───────── 機能 ───────── */

const MODULE_INFO: { id: keyof Modules; label: string; body: string }[] = [
  {
    id: "news",
    label: "ニュース",
    body: "Google ニュースと媒体の RSS から、研究テーマに合う記事を集め、論文と同じように受信箱で選びます。検索語は「研究テーマ」に、媒体の RSS は config/news.yaml に書きます。",
  },
  {
    id: "sns",
    label: "SNS",
    body: "Bluesky（と、有効にしたときは X）の投稿を集め、広がり方（だれがだれに反応したか・日ごとの件数）を分析します。計算社会科学の研究向け。集めた投稿は第三者のものなので、外に出さずに使います。",
  },
];

/** 追加の機能の入り切り（docs/library-design.md §2）。論文・文献庫・つながりは常に使う */
function ModulesPanel({ initial, onChanged }: { initial: Modules; onChanged: () => Promise<void> }) {
  const [modules, setModules] = useState(initial);
  const [pending, start] = useTransition();
  const router = useRouter();
  const dirty = modules.news !== initial.news || modules.sns !== initial.sns;
  const save = () =>
    start(async () => {
      const r = await saveModulesAction(modules);
      (r.ok ? toast.success : toast.error)(r.message);
      if (r.ok) {
        await onChanged();
        // タブと ⌘K（画面の枠）も描き直す
        router.refresh();
      }
    });
  return (
    <div className="grid gap-4">
      <p className="text-[0.86rem] leading-[1.75] text-ink2">
        論文の収集・受信箱・文献庫・つながりの図は、いつでも使えます。ここでは、研究に合わせて足す機能を選びます。切った機能は、タブ・⌘K・仕事に出ず、候補の仕事でも集めません（集めたデータは消しません）。
      </p>
      {MODULE_INFO.map((m) => (
        <section key={m.id} className="rounded-card border border-border bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-serif text-[1.1rem] font-bold">{m.label}</h2>
            <Segmented
              label={`${m.label}の機能`}
              value={modules[m.id] ? "on" : "off"}
              onValueChange={(v) => setModules((x) => ({ ...x, [m.id]: v === "on" }))}
              options={[
                { value: "on", label: "使う" },
                { value: "off", label: "使わない" },
              ]}
            />
          </div>
          <p className="mt-2 text-[0.84rem] leading-[1.75] text-ink2">{m.body}</p>
        </section>
      ))}
      <div>
        <Button variant="primary" size="md" onClick={save} disabled={!dirty || pending}>
          機能を保存
        </Button>
      </div>
    </div>
  );
}

/* ───────── 鍵 ───────── */

function KeysPanel({ services, onChanged }: { services: ServiceView[]; onChanged: () => Promise<void> }) {
  return (
    <div className="grid gap-4">
      <p className="max-w-[72ch] text-[0.86rem] leading-[1.75] text-ink2">
        どれも任意です。鍵が無くても、見本のデータを見たり、論文を集めたりできます。保存した鍵はこの画面には出さず、「設定済み」とだけ表示します。
      </p>
      {services.map((s) => (
        <ServiceCard key={s.id} s={s} onChanged={onChanged} />
      ))}
    </div>
  );
}

function ServiceCard({ s, onChanged }: { s: ServiceView; onChanged: () => Promise<void> }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const anySet = s.status.some((x) => x.where.state === "set");
  const locked = s.status.some((x) => x.where.state === "process");
  const typed = Object.values(values).some((v) => v.trim());

  const save = () =>
    start(async () => {
      const r = await saveKeysAction(s.id, values);
      (r.ok ? toast.success : toast.error)(r.message, { id: `key-${s.id}` });
      if (r.ok) {
        setValues({});
        setResult(null);
        await onChanged();
      }
    });
  const test = () =>
    start(async () => {
      setResult(null);
      setResult(await testKeysAction(s.id, values));
    });
  const clear = () =>
    start(async () => {
      const r = await clearKeysAction(s.id);
      (r.ok ? toast.success : toast.error)(r.message, { id: `key-${s.id}` });
      setResult(null);
      await onChanged();
    });

  return (
    <section aria-labelledby={`svc-${s.id}`} className="rounded-card border border-border bg-surface p-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id={`svc-${s.id}`} className="font-serif text-[1.1rem] font-bold">
          {s.label}
        </h2>
        <a href={s.howto} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[0.82rem]">
          取り方
          <ExternalLink className="size-3.5" aria-hidden />
        </a>
      </div>
      <p className="mt-1 max-w-[72ch] text-[0.84rem] leading-[1.7] text-ink2">{s.purpose}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {s.fields.map((f) => {
          const st = s.status.find((x) => x.name === f.name)!.where;
          const id = `f-${f.name}`;
          return (
            <div key={f.name}>
              <label htmlFor={id} className="flex flex-wrap items-center gap-2 text-[0.82rem] font-semibold text-ink2">
                {f.label}
                <code className="font-mono text-[0.72rem] font-normal text-ink3">{f.name}</code>
                <KeyState where={st} />
              </label>
              <input
                id={id}
                type={f.secret ? "password" : "text"}
                autoComplete="off"
                spellCheck={false}
                disabled={st.state === "process"}
                value={values[f.name] ?? ""}
                placeholder={st.state === "set" ? "設定済み（変えるときだけ入れる）" : (f.placeholder ?? "")}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                className={cn(inputCls, "mt-1 font-mono")}
              />
            </div>
          );
        })}
      </div>
      {locked ? <p className="mt-2 text-[0.8rem] text-ink3">環境変数で決まっている鍵は、ここでは変えられません。</p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" size="md" onClick={save} disabled={pending || !typed || locked}>
          保存
        </Button>
        <Button size="md" onClick={test} disabled={pending || !!s.noTest || (!typed && !anySet && !locked)}>
          試す
        </Button>
        {anySet ? (
          <Button variant="danger" size="md" onClick={clear} disabled={pending || locked}>
            消す
          </Button>
        ) : null}
        {result ? (
          <span role="status" className={cn("text-[0.84rem]", result.ok ? "text-accent" : "text-danger")}>
            {result.message}
          </span>
        ) : s.noTest ? (
          <span className="text-[0.8rem] text-ink3">{s.noTest}</span>
        ) : null}
      </div>
    </section>
  );
}

function KeyState({ where }: { where: ServiceView["status"][number]["where"] }) {
  if (where.state === "set")
    return (
      <span title={where.file} className="rounded-full border border-border bg-surface2 px-2 py-0.5 text-[0.72rem] font-semibold text-ink2">
        設定済み
      </span>
    );
  if (where.state === "process") return <span className="rounded-full border border-border px-2 py-0.5 text-[0.72rem] text-ink3">環境変数</span>;
  return <span className="rounded-full border border-dashed border-border px-2 py-0.5 text-[0.72rem] text-ink3">未設定</span>;
}

/* ───────── 研究テーマ ───────── */

const toLines = (xs: string[]) => xs.join("\n");
const fromLines = (s: string) => s.split("\n");
const groupsToText = (gs: string[][]) => gs.map((g) => g.join(", ")).join("\n");
const groupsFromText = (s: string) => s.split("\n").map((l) => l.split(/[,、，]/).map((x) => x.trim()).filter(Boolean));

/** 1 行に 1 つ書く欄。打っているあいだの空白や空行は残し、保存のときに整える */
function ListArea({ id, value, onChange, rows = 3, parse = fromLines, format = toLines, placeholder }: { id: string; value: string[] | string[][]; onChange: (v: never) => void; rows?: number; parse?: (s: string) => unknown; format?: (v: never) => string; placeholder?: string }) {
  const [text, setText] = useState(() => format(value as never));
  return (
    <textarea
      id={id}
      rows={rows}
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parse(e.target.value) as never);
      }}
      className={areaCls}
    />
  );
}

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="text-[0.82rem] font-semibold text-ink2">
        {label}
      </label>
      <div className="mt-1">{children}</div>
      {hint ? <p className="mt-1 text-[0.78rem] leading-[1.6] text-ink3">{hint}</p> : null}
    </div>
  );
}

function Block({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-card border border-border bg-surface p-5">
      <h2 className="font-serif text-[1.1rem] font-bold">{title}</h2>
      {lead ? <p className="mt-1 max-w-[72ch] text-[0.84rem] leading-[1.7] text-ink2">{lead}</p> : null}
      <div className="mt-4 grid gap-4">{children}</div>
    </section>
  );
}

function Row({ children, onRemove, removeLabel }: { children: ReactNode; onRemove: () => void; removeLabel: string }) {
  return (
    <div className="grid gap-3 rounded-card-sm border border-border bg-bg p-4">
      {children}
      <div>
        <Button variant="danger" onClick={onRemove}>
          <Trash2 aria-hidden />
          {removeLabel}
        </Button>
      </div>
    </div>
  );
}

const SOURCE_INFO: { id: PaperSourceId; label: string; note: string }[] = [
  { id: "arxiv", label: "arXiv", note: "物理・数学・計算機科学などのプレプリント" },
  { id: "pubmed", label: "PubMed", note: "医学・生命科学。鍵は無くても使えます" },
  { id: "crossref", label: "Crossref", note: "DOI のある論文全般。人文・社会科学に強い（要旨が無いものも多い）" },
  { id: "semanticscholar", label: "Semantic Scholar", note: "分野を問わない。鍵があると安定します（設定 → 鍵）" },
];

function ThemePanel({ initial, modules }: { initial: ThemeForm; modules: Modules }) {
  const [form, setForm] = useState(initial);
  // 保存したら欄を作り直す（打った途中の形ではなく、整えた値を出す）
  const [rev, setRev] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const set = (f: (d: ThemeForm) => ThemeForm) => setForm((d) => f(d));

  const catOptions = form.papers.categories.map((c, i) => ({ value: c.id || `#${i}`, label: c.label || `（名前のない分類 ${i + 1}）` }));

  const setCat = (i: number, patch: Partial<CategoryForm>) => set((d) => ({ ...d, papers: { ...d.papers, categories: d.papers.categories.map((c, j) => (j === i ? { ...c, ...patch } : c)) } }));
  const removeCat = (i: number) =>
    set((d) => {
      const gone = d.papers.categories[i];
      // 消した分類を指していた検索語は「分類を選ぶ」に戻し、足したばかりの分類（#番号）の指し先をずらす
      const fix = (cat: string) => {
        if (cat === gone.id && gone.id) return "";
        if (cat.startsWith("#")) {
          const n = Number(cat.slice(1));
          return n === i ? "" : n > i ? `#${n - 1}` : cat;
        }
        return cat;
      };
      return {
        ...d,
        papers: { ...d.papers, categories: d.papers.categories.filter((_, j) => j !== i), queries: d.papers.queries.map((q) => ({ ...q, category: fix(q.category) })) },
        news: { ...d.news, queries: d.news.queries.map((q) => ({ ...q, category: fix(q.category) })) },
      };
    });
  const setPq = (i: number, patch: Partial<PaperQueryForm>) => set((d) => ({ ...d, papers: { ...d.papers, queries: d.papers.queries.map((q, j) => (j === i ? { ...q, ...patch } : q)) } }));
  const setNq = (i: number, patch: Partial<NewsQueryForm>) => set((d) => ({ ...d, news: { ...d.news, queries: d.news.queries.map((q, j) => (j === i ? { ...q, ...patch } : q)) } }));

  const save = () =>
    start(async () => {
      const r = await saveThemeAction(form);
      if (r.ok) {
        setForm(r.theme);
        setErrors([]);
        setRev((n) => n + 1);
        toast.success("研究テーマを保存しました。次に集めるときから使います", { id: "theme" });
      } else {
        setErrors(r.errors);
        toast.error("保存できませんでした。下の理由を直してください", { id: "theme" });
      }
    });

  return (
    <div key={rev} className="grid gap-5">
      <Block title="研究テーマ" lead="何を調べているかを、英語で 1〜2 文。論文の関連度の判定（Jev との比較）の問いに使います。">
        <Field label="テーマ" htmlFor="topic">
          <textarea id="topic" rows={2} value={form.papers.topic} onChange={(e) => set((d) => ({ ...d, papers: { ...d.papers, topic: e.target.value } }))} className={areaCls} />
        </Field>
      </Block>

      <Block title="分類" lead="集めた論文とニュースを分ける名前。書いた順に画面と文献一覧に並びます。条件を書くと、その語に当たる論文だけを関係ありとみなします（空なら検索語に当たったものを全部通します）。">
        {form.papers.categories.map((c, i) => (
          <Row key={c.id || `new-${i}`} onRemove={() => removeCat(i)} removeLabel="この分類を消す">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="名前" htmlFor={`cat-${i}-label`}>
                <input id={`cat-${i}-label`} value={c.label} onChange={(e) => setCat(i, { label: e.target.value })} className={inputCls} />
              </Field>
              <Field label="英語の名前（任意）" htmlFor={`cat-${i}-en`} hint={c.id ? undefined : "新しい分類の内部の名前にも使います"}>
                <input id={`cat-${i}-en`} value={c.labelEn} onChange={(e) => setCat(i, { labelEn: e.target.value })} className={inputCls} />
              </Field>
            </div>
            {c.advanced ? (
              <p className="text-[0.82rem] text-ink3">条件：papers.yaml に細かい規則（terms・rules）を書いています。変えるときは papers.yaml で。</p>
            ) : (
              <Field label="関係ありとみなす条件" htmlFor={`cat-${i}-groups`} hint="1 行が 1 グループ。語は「,」か「、」で区切ります。各行から 1 語でも当たれば関係ありとみなします。">
                <ListArea id={`cat-${i}-groups`} value={c.groups} parse={groupsFromText} format={groupsToText as never} onChange={(v: string[][]) => setCat(i, { groups: v })} placeholder={"cancer, tumor, oncology\nscreening, early detection"} />
              </Field>
            )}
          </Row>
        ))}
        <div>
          <Button onClick={() => set((d) => ({ ...d, papers: { ...d.papers, categories: [...d.papers.categories, { id: "", label: "", labelEn: "", advanced: false, groups: [] }] } }))}>
            <Plus aria-hidden />
            分類を足す
          </Button>
        </div>
      </Block>

      <Block title="論文の収集元" lead="OpenAlex（分野を問わない査読論文が中心）はいつも使います。分野に合わせて足してください。足した収集元は、下の「OpenAlex」の検索語で探します（収集元ごとに語を変えるときは config/papers.yaml の queries に pubmed・crossref・semanticscholar を書きます）。">
        <div className="grid gap-2.5">
          {SOURCE_INFO.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-3">
              <span className="min-w-40 text-[0.86rem] text-ink2">{s.label}</span>
              <Segmented
                label={`${s.label}で探す`}
                value={form.papers.sources[s.id] ? "on" : "off"}
                onValueChange={(v) => set((d) => ({ ...d, papers: { ...d.papers, sources: { ...d.papers.sources, [s.id]: v === "on" } } }))}
                options={[
                  { value: "on", label: "探す" },
                  { value: "off", label: "探さない" },
                ]}
              />
              <span className="text-[0.78rem] text-ink3">{s.note}</span>
            </div>
          ))}
        </div>
      </Block>

      <Block title="論文の検索語" lead="OpenAlex（と、足した収集元）と arXiv（プレプリント）で探す語。1 行に 1 つ、英語で書きます。">
        {form.papers.queries.map((q, i) => (
          <Row key={q.id || `new-${i}`} onRemove={() => set((d) => ({ ...d, papers: { ...d.papers, queries: d.papers.queries.filter((_, j) => j !== i) } }))} removeLabel="この検索語を消す">
            <FilterSelect label={`論文の検索語 ${i + 1} の分類`} prefix="分類: " value={q.category} onValueChange={(v) => setPq(i, { category: v })} options={catOptions} className="justify-self-start" />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="OpenAlex ほか" htmlFor={`pq-${i}-oa`}>
                <ListArea id={`pq-${i}-oa`} value={q.openalex} onChange={(v: string[]) => setPq(i, { openalex: v })} rows={4} />
              </Field>
              <Field label="arXiv（任意）" htmlFor={`pq-${i}-ax`}>
                <ListArea id={`pq-${i}-ax`} value={q.arxiv} onChange={(v: string[]) => setPq(i, { arxiv: v })} rows={4} />
              </Field>
            </div>
          </Row>
        ))}
        <div>
          <Button onClick={() => set((d) => ({ ...d, papers: { ...d.papers, queries: [...d.papers.queries, { id: "", category: "", openalex: [], arxiv: [] }] } }))}>
            <Plus aria-hidden />
            検索語を足す
          </Button>
        </div>
      </Block>

      {modules.news ? (
        <Block title="ニュース" lead={<>媒体の RSS と並び順の重みは、設定ファイル（config/news.yaml）で直します。</>}>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[0.86rem] text-ink2">Google ニュースで探す</span>
            <Segmented
              label="Google ニュースで探す"
              value={form.news.googleNews ? "on" : "off"}
              onValueChange={(v) => set((d) => ({ ...d, news: { ...d.news, googleNews: v === "on" } }))}
              options={[
                { value: "on", label: "探す" },
                { value: "off", label: "探さない" },
              ]}
            />
          </div>
          <p className="-mt-2 text-[0.78rem] leading-[1.6] text-ink3">Google ニュースの RSS は個人で読む用途に限られます。集めた見出しを公開・再配布しないでください。</p>
          {form.news.queries.map((q, i) => (
            <Row key={q.id || `new-${i}`} onRemove={() => set((d) => ({ ...d, news: { ...d.news, queries: d.news.queries.filter((_, j) => j !== i) } }))} removeLabel="この検索語を消す">
              <FilterSelect label={`ニュースの検索語 ${i + 1} の分類`} prefix="分類: " value={q.category} onValueChange={(v) => setNq(i, { category: v })} options={catOptions} className="justify-self-start" />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="日本語" htmlFor={`nq-${i}-ja`}>
                  <ListArea id={`nq-${i}-ja`} value={q.ja} onChange={(v: string[]) => setNq(i, { ja: v })} rows={4} />
                </Field>
                <Field label="英語" htmlFor={`nq-${i}-en`}>
                  <ListArea id={`nq-${i}-en`} value={q.en} onChange={(v: string[]) => setNq(i, { en: v })} rows={4} />
                </Field>
              </div>
            </Row>
          ))}
          <div>
            <Button onClick={() => set((d) => ({ ...d, news: { ...d.news, queries: [...d.news.queries, { id: "", category: "", ja: [], en: [] }] } }))}>
              <Plus aria-hidden />
              検索語を足す
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="総合媒体から拾う語（日本語）" htmlFor="ok-ja" hint="NHK などの総合媒体は、この語に当たる記事だけを残します">
              <ListArea id="ok-ja" value={form.news.outletKeywords.ja} onChange={(v: string[]) => set((d) => ({ ...d, news: { ...d.news, outletKeywords: { ...d.news.outletKeywords, ja: v } } }))} rows={4} />
            </Field>
            <Field label="総合媒体から拾う語（英語）" htmlFor="ok-en">
              <ListArea id="ok-en" value={form.news.outletKeywords.en} onChange={(v: string[]) => set((d) => ({ ...d, news: { ...d.news, outletKeywords: { ...d.news.outletKeywords, en: v } } }))} rows={4} />
            </Field>
          </div>
        </Block>
      ) : null}
      {modules.sns ? (
        <Block title="SNS" lead="キーワードで投稿を集めるときの既定の語。1 行に 1 つ。">
          <Field label="キーワード" htmlFor="sns-kw">
            <ListArea id="sns-kw" value={form.sns.keywords} onChange={(v: string[]) => set((d) => ({ ...d, sns: { keywords: v } }))} />
          </Field>
        </Block>
      ) : null}
      <Block title="候補を届ける" lead="週 1 回の「候補を集めて届ける」で、どこに届けるか。1 回に届ける候補の数（優先度の高い順）。">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[0.86rem] text-ink2">届け先</span>
          <Segmented
            label="候補の届け先"
            value={form.candidates.delivery}
            onValueChange={(v) => set((d) => ({ ...d, candidates: { ...d.candidates, delivery: v } }))}
            options={[
              { value: "app", label: "この画面の受信箱" },
              { value: "discord", label: "Discord" },
            ]}
          />
        </div>
        <p className="-mt-2 text-[0.78rem] leading-[1.6] text-ink3">
          {form.candidates.delivery === "app"
            ? "候補は論文・ニュースの「未処理」に入ります。届いてから一定の日数（candidates.json の adopt_window_days、既定は 28 日）のうちに採用・却下しなかった候補は外します。"
            : "候補を Discord に 1 件 1 通で送り、👍 を付けたものを次の実行で「採用」に入れます。鍵の設定で、送り先の Webhook と 👍 を読む Bot のトークンが要ります。"}
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="論文" htmlFor="max-papers">
            <input id="max-papers" type="number" min={0} max={50} value={form.candidates.maxPapers} onChange={(e) => set((d) => ({ ...d, candidates: { ...d.candidates, maxPapers: Number(e.target.value) } }))} className={inputCls} />
          </Field>
          {modules.news ? (
            <Field label="ニュース" htmlFor="max-news">
              <input id="max-news" type="number" min={0} max={50} value={form.candidates.maxNews} onChange={(e) => set((d) => ({ ...d, candidates: { ...d.candidates, maxNews: Number(e.target.value) } }))} className={inputCls} />
            </Field>
          ) : null}
        </div>
        <Field label="👍 を数える人（Discord で届けるとき）" htmlFor="adopt-ids" hint="Discord のユーザー ID を 1 行に 1 つ。空なら Bot 以外の誰の 👍 でも採用します（共有のチャンネルで使うなら必ず書く）">
          <ListArea id="adopt-ids" value={form.candidates.adoptUserIds} onChange={(v: string[]) => set((d) => ({ ...d, candidates: { ...d.candidates, adoptUserIds: v } }))} rows={2} />
        </Field>
      </Block>

      <div className="sticky bottom-0 -mx-5 flex flex-wrap items-center gap-3 border-t border-border bg-bg/95 px-5 py-3 backdrop-blur">
        <Button variant="primary" size="lg" onClick={save} disabled={pending}>
          研究テーマを保存
        </Button>
        {errors.length ? (
          <ul role="alert" className="grid gap-0.5 text-[0.84rem] text-danger">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        ) : (
          <span className="text-[0.8rem] text-ink3">保存すると、config/ の papers.yaml・news.yaml・sns.yaml・candidates.json を書き直します（注釈とほかの項目は残します）</span>
        )}
      </div>
    </div>
  );
}

/* ───────── データの置き場所 ───────── */

function DataDirPanel({ view, onChanged }: { view: DataDirView; onChanged: () => Promise<void> }) {
  const [dir, setDir] = useState(view.saved ?? view.current);
  const [pending, start] = useTransition();
  const fromEnv = view.source === "env";
  if (view.source === "demo")
    return (
      <section className="rounded-card border border-border bg-surface p-5">
        <h2 className="font-serif text-[1.1rem] font-bold">データの置き場所</h2>
        <p className="mt-2 text-[0.86rem] leading-[1.75] text-ink2">
          いまは見本のデータ（架空のデータの写し：<code className="break-all">{view.current}</code>）を見ています。見本を閉じると、自分のデータの置き場所を選べます。
        </p>
      </section>
    );
  const pendingRestart = !fromEnv && view.saved && view.saved !== view.current;

  const save = () =>
    start(async () => {
      const r = await saveDataDirAction(dir);
      (r.ok ? toast.success : toast.error)(r.message, { id: "datadir" });
      if (r.ok) await onChanged();
    });

  return (
    <section className="rounded-card border border-border bg-surface p-5">
      <h2 className="font-serif text-[1.1rem] font-bold">データの置き場所</h2>
      <p className="mt-1 max-w-[72ch] text-[0.84rem] leading-[1.7] text-ink2">
        集めた論文・ニュース・SNS の投稿と、研究テーマの設定（config/）を置くフォルダ。自分のノートのフォルダなど、どこにでも置けます。
      </p>
      <dl className="mt-4 grid gap-x-6 gap-y-2 text-[0.86rem] sm:grid-cols-[9em_1fr]">
        <dt className="text-ink3">いま使っている場所</dt>
        <dd className="font-mono text-[0.82rem] break-all">{view.current}</dd>
        <dt className="text-ink3">決めているところ</dt>
        <dd>
          {fromEnv ? (
            <>
              環境変数 <code>RESEARCH_DESK_DATA</code>
              {view.envFile ? <>（{view.envFile}）</> : null}
            </>
          ) : view.source === "settings" ? (
            <>この画面の設定（{view.settingsFile}）</>
          ) : (
            <>既定（リポジトリの data/）</>
          )}
        </dd>
      </dl>
      {fromEnv ? (
        <p className="mt-4 text-[0.84rem] leading-[1.7] text-ink3">環境変数（.env）で決まっているので、ここでは変えられません。変えるときは .env の RESEARCH_DESK_DATA を直すか消してください。</p>
      ) : (
        <div className="mt-4 grid max-w-[720px] gap-2">
          <label htmlFor="data-dir" className="text-[0.82rem] font-semibold text-ink2">
            新しい場所
          </label>
          <div className="flex flex-wrap gap-2">
            <input id="data-dir" value={dir} onChange={(e) => setDir(e.target.value)} spellCheck={false} className={cn(inputCls, "flex-1 font-mono")} placeholder="~/Documents/Research Desk" />
            <Button variant="primary" size="md" onClick={save} disabled={pending || !dir.trim()}>
              保存
            </Button>
          </div>
          <p className="text-[0.78rem] leading-[1.6] text-ink3">無いフォルダは作ります。いまのデータは動かさないので、移すときはフォルダごと写してから選んでください。画面を起動し直したときから使います。</p>
          {pendingRestart ? <p className="text-[0.84rem] text-warn-ink">起動し直すと {view.saved} を使います。</p> : null}
        </div>
      )}
    </section>
  );
}

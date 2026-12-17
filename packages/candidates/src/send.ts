// 論文とニュースの候補を、研究アプリに溜める前に届ける。届け先は candidates.json の delivery で選ぶ：
//   "app"     … 画面の受信箱（論文・ニュースの「未処理」）に残す。画面で採用・却下する（docs/gui-design.md §2.4）
//   "discord" … Discord に 1 件 1 通で送り、👍 を付けたものを次の実行で「採用」に入れる（書いていなければこちら）
// 詳しいルールは README.md。
//
//   bun run candidates                # 取り込み → 収集 → 送信 → 手元の未処理を外す（週 1 回）
//   bun run candidates --dry-run      # 何も書き換えず、送る内容と件数だけ表示（外部の API も呼ばない。日本語の紹介は作らない）
//   bun run candidates --force        # 今週すでに送っていても実行する
//   bun run candidates --no-collect   # 収集を飛ばす（手元の未処理だけ送る）
//   bun run candidates --clear        # 送らずに、手元の未処理を外すだけ
//
// 流れ:
//   1. 前回までに送った候補のうち、👍 が付いたものを研究アプリの「採用」に入れる（DISCORD_BOT_TOKEN が要る）
//   2. 論文とニュースを収集する（papers:collect / news:collect）
//   3. 未処理（status: new）を優先度順に、論文・ニュースそれぞれ上限まで、Discord に 1 件 1 通で送る（app なら受信箱に入れる）
//   4. 未処理は手元から外し、dismissed.json に記録して二度と取り込まない
//      （手で papers.manual.json に入れた論文と、app で受信箱に入れて adopt_window_days 日以内のものは外さない）

import fs from "node:fs";
import { configPath, dataPath, loadEnv, loadModules, REPO_ROOT, writeFileAtomic } from "@research-desk/shared";
import { chatEndpoint, missingKeys } from "@research-desk/shared/llm";
import { hasPaperQueries, loadGuardrails, loadConfig as loadPapersConfig } from "@research-desk/papers/config";
import { byPriority } from "@research-desk/papers/order";
import { addDismissed as dismissPapers } from "@research-desk/papers/store/dismissed";
import { loadPapersFile, paperKey, savePapersFile } from "@research-desk/papers/store/merge";
import { isBlocklisted } from "@research-desk/papers/validate/preprint";
import { PAPERS_JSON } from "@research-desk/papers/paths";
import type { Paper } from "@research-desk/papers/types";
import { addDismissed as dismissNews, articleKey, loadArticlesFile, saveArticlesFile } from "@research-desk/news/store";
import { ARTICLES_JSON } from "@research-desk/news/paths";
import type { NewsArticle } from "@research-desk/news/types";
import { loadConfig as loadSnsConfig } from "@research-desk/sns/config";
import { enqueueTrack } from "@research-desk/sns/track/queue";
import { activeRefs, addToInbox, deliveryOf, inboxRef, loadInbox, pruneInbox, saveInbox, shouldDrop, type Delivery } from "./inbox.js";

const POSTED = dataPath("candidates", "posted.json");

type Config = {
  summary_model: string;
  max_papers: number;
  max_news: number;
  adopt_emoji: string;
  adopt_window_days: number;
  min_days_between_runs: number;
  /** 👍 を数える Discord のユーザー ID。空なら Bot 以外の誰の 👍 でも採用する */
  adopt_user_ids?: string[];
  /** 届け先。書いていなければ Discord */
  delivery?: Delivery;
};
type Entry = {
  kind: "paper" | "news";
  id: string;
  title: string;
  messageId: string;
  channelId: string;
  postedAt: string;
  adoptedAt: string | null;
  /** 手元から外したあとでも、👍 が付けば元の形で戻せるように丸ごと持っておく */
  record: Paper | NewsArticle;
};
type Posted = { updatedAt: string; lastRun: string | null; entries: Entry[] };

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const clearOnly = args.has("--clear");

/** スリープ復帰直後などで通信が詰まっても落ちないよう、1 回 30 秒で打ち切り、最大 6 回まで間を空けて再試行する */
async function fetchRetry(url: string, init: RequestInit = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
      // Discord の流量制限。言われた秒数だけ待って同じ要求を出し直す
      if (res.status === 429 && attempt < 5) {
        const body = (await res.json().catch(() => ({}))) as { retry_after?: number };
        await sleep(Math.ceil((body.retry_after ?? 2) * 1000));
        continue;
      }
      return res;
    } catch (e) {
      if (attempt >= 5) throw e;
      console.error(`通信に失敗、再試行 ${attempt + 1}/5: ${(e as Error).message}`);
      await sleep(20_000 * (attempt + 1));
    }
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function todayJST(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
}

function loadPosted(): Posted {
  if (!fs.existsSync(POSTED)) return { updatedAt: "", lastRun: null, entries: [] };
  return JSON.parse(fs.readFileSync(POSTED, "utf8")) as Posted;
}

function savePosted(p: Posted) {
  if (dryRun) return;
  p.updatedAt = new Date().toISOString();
  writeFileAtomic(POSTED, `${JSON.stringify(p, null, 2)}\n`);
}

// ---------- 1. 👍 の付いた候補を「採用」に入れる ----------

async function pickUpReactions(posted: Posted, cfg: Config): Promise<{ papers: number; news: number }> {
  const token = process.env.DISCORD_BOT_TOKEN;
  const done = { papers: 0, news: 0 };
  if (!token) {
    console.log("DISCORD_BOT_TOKEN が無いので、👍 の取り込みは飛ばす");
    return done;
  }
  const since = Date.now() - cfg.adopt_window_days * 86400_000;
  const open = posted.entries.filter((e) => !e.adoptedAt && Date.parse(e.postedAt) >= since);
  const adopted: Entry[] = [];
  // 共有チャンネルで使うなら adopt_user_ids に自分の ID を書く。書かなければ Bot 以外の誰の 👍 でも採用する
  const allowed = cfg.adopt_user_ids ?? [];
  let forbidden = false;
  for (const e of open) {
    // 押した人は 100 人ずつ返る。数える人が見つかるか、最後のページまで読む
    let after = "";
    for (;;) {
      const url = `https://discord.com/api/v10/channels/${e.channelId}/messages/${e.messageId}/reactions/${encodeURIComponent(cfg.adopt_emoji)}?limit=100${after ? `&after=${after}` : ""}`;
      const res = await fetchRetry(url, { headers: { authorization: `Bot ${token}` } });
      if (res.status === 404) break; // メッセージが消された、またはまだ誰も押していない
      if (res.status === 401 || res.status === 403) {
        console.error(`Bot がチャンネルを読めない (${res.status})。Bot をチャンネルに入れ、「メッセージ履歴を読む」を許可する`);
        forbidden = true;
        break;
      }
      if (!res.ok) {
        console.error(`リアクションの取得に失敗 (${res.status}): ${await res.text()}`);
        break;
      }
      const users = (await res.json()) as { id: string; bot?: boolean }[];
      if (users.some((u) => !u.bot && (allowed.length === 0 || allowed.includes(u.id)))) {
        adopted.push(e);
        break;
      }
      if (users.length < 100) break;
      after = users[users.length - 1].id;
      await sleep(300);
    }
    if (forbidden) break;
    await sleep(300);
  }
  if (!adopted.length) return done;

  const now = new Date().toISOString();
  const papersFile = loadPapersFile(PAPERS_JSON);
  const byKey = new Map(papersFile.papers.map((p) => [paperKey(p), p]));
  const articles = loadArticlesFile().articles;
  const byArticle = new Map(articles.map((a) => [articleKey(a), a]));
  const adoptedNews: { articleId: string; adoptedAt: string }[] = [];
  for (const e of adopted) {
    if (e.kind === "paper") {
      const rec = e.record as Paper;
      const cur = byKey.get(paperKey(rec));
      if (cur) {
        if (cur.status === "new") cur.status = "queued";
      } else papersFile.papers.push({ ...rec, status: "queued" });
      done.papers++;
    } else {
      const rec = e.record as NewsArticle;
      const cur = byArticle.get(articleKey(rec));
      if (cur) {
        if (cur.status === "new") cur.status = "queued";
      } else articles.push({ ...rec, status: "queued" });
      adoptedNews.push({ articleId: (cur ?? rec).id, adoptedAt: now });
      done.news++;
    }
    e.adoptedAt = now;
    console.log(`採用: ${e.title}`);
  }
  if (!dryRun) {
    if (done.papers) savePapersFile(PAPERS_JSON, papersFile.papers);
    if (done.news) saveArticlesFile(ARTICLES_JSON, articles);
    // 採用した記事を SNS の追跡に積む（sns.yaml の track.enabled のときだけ。追うのは sns:track）。
    // このあとの収集・送信が失敗しても、積むところまでは済ませる。積めなくても、sns:track が採用済みの記事から拾う
    if (adoptedNews.length && loadModules().sns) {
      try {
        const n = await enqueueTrack(adoptedNews, loadSnsConfig());
        if (n) console.log(`SNS の追跡に ${n} 件を積んだ`);
      } catch (e) {
        console.warn(`SNS の追跡に積めませんでした（sns:track が採用済みの記事から拾います）: ${(e as Error).message}`);
      }
    }
  }
  return done;
}

// ---------- 2. 収集 ----------

function run(script: string): boolean {
  console.log(`> bun run ${script}`);
  const r = Bun.spawnSync([process.execPath, "run", script], { cwd: REPO_ROOT, stdout: "inherit", stderr: "inherit" });
  if (r.exitCode !== 0) console.error(`${script} が失敗した (exit ${r.exitCode})。手元にある未処理だけで続ける`);
  return r.exitCode === 0;
}

// ---------- 3. 送信 ----------

/**
 * 日本語の短い紹介を作る。鍵が無いか失敗したら null（呼び出し側で原文の抜粋を使う）。
 * 送り先はモデル名で決まる（@cf/… は Workers AI、それ以外は OpenRouter。@research-desk/shared/llm）
 */
async function summarize(title: string, body: string, model: string): Promise<string | null> {
  // 試運転では課金のある API を呼ばない
  if (missingKeys(model).length || dryRun) return null;
  const endpoint = chatEndpoint(model);
  const res = await fetchRetry(endpoint.url, {
    method: "POST",
    headers: endpoint.headers,
    body: JSON.stringify({
      ...endpoint.extraBody,
      model,
      // 推論するモデル（gpt-oss など）は推論にも枠を使うので、紹介 2〜3 行でも余裕を持たせる
      max_tokens: endpoint.provider === "workers-ai" ? 2000 : 400,
      messages: [
        {
          role: "system",
          content: [
            "論文やニュースのタイトルと要旨から、日本語の短い紹介を書く。出力は次の形式だけ。前置き不要。",
            "🇯🇵 <タイトルの日本語訳。元が日本語ならそのまま>",
            "📝 <何をどう調べ、何がわかったか（ニュースなら何が起きたか）を2文>",
            "だ・である調。要旨に無い数字は作らない。要旨が無ければ 📝 の行は「要旨なし」とだけ書く。",
          ].join("\n"),
        },
        { role: "user", content: `Title: ${title}\n\nAbstract:\n${body.slice(0, 6000) || "(none)"}` },
      ],
    }),
  });
  if (!res.ok) {
    console.error(`要約に失敗 (${res.status}): ${(await res.text()).slice(0, 200)}`);
    return null;
  }
  const out = ((await res.json()) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content?.trim();
  return out?.startsWith("🇯🇵") ? out : null;
}

function clip(s: string | null | undefined, n: number): string {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

async function paperEmbed(p: Paper, cfg: Config) {
  const summary = await summarize(p.title, p.abstract ?? "", cfg.summary_model);
  return {
    title: clip(p.title, 250),
    url: p.url,
    color: 0x1d2bd8,
    description: clip(summary ?? (p.abstractJa || p.abstract || "（要旨なし）"), 900),
    fields: [
      { name: "著者", value: clip(p.authors, 200) || "不明", inline: false },
      { name: "掲載", value: clip(p.venue, 100) || "—", inline: true },
      { name: "年", value: p.year != null ? String(p.year) : "—", inline: true },
      { name: "被引用", value: p.citedByCount != null ? String(p.citedByCount) : "—", inline: true },
    ],
    footer: { text: `論文 · ${p.category} · 優先度 ${p.priorityScore ?? "—"}` },
  };
}

async function newsEmbed(a: NewsArticle, cfg: Config) {
  const summary = a.lang === "ja" ? null : await summarize(a.title, a.snippet ?? "", cfg.summary_model);
  return {
    title: clip(a.title, 250),
    url: a.url,
    color: 0xd23f16,
    description: clip(summary ?? (a.snippet || "（抜粋なし）"), 900),
    fields: [
      { name: "媒体", value: clip(a.sourceName, 100) || "—", inline: true },
      { name: "日付", value: a.publishedAt ? a.publishedAt.slice(0, 10) : "—", inline: true },
    ],
    footer: { text: `ニュース · ${a.category} · 優先度 ${a.priorityScore ?? "—"}` },
  };
}

async function post(webhook: string, payload: unknown): Promise<{ id: string; channel_id: string }> {
  const res = await fetchRetry(`${webhook}${webhook.includes("?") ? "&" : "?"}wait=true`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Discord ${res.status}: ${await res.text()}`);
  return (await res.json()) as { id: string; channel_id: string };
}

// ---------- 4. 手元の未処理を外す ----------

/** 手元の未処理を外す。受信箱（app）に入れて期限の内にある候補は残し、受信箱の記録も片付ける */
function clearLocal(cfg: Config): { papers: number; news: number } {
  const now = new Date();
  const inbox = loadInbox();
  const active = deliveryOf(cfg) === "app" ? activeRefs(inbox, cfg.adopt_window_days, now) : new Set<string>();
  const papersFile = loadPapersFile(PAPERS_JSON);
  const dropP = papersFile.papers.filter((p) => p.status === "new" && p.source !== "manual" && shouldDrop("paper", paperKey(p), active));
  const articles = loadArticlesFile().articles;
  const dropN = articles.filter((a) => a.status === "new" && shouldDrop("news", articleKey(a), active));
  if (!dryRun) {
    const stillNew = new Set([
      ...papersFile.papers.filter((p) => p.status === "new" && !dropP.includes(p)).map((p) => inboxRef("paper", paperKey(p))),
      ...articles.filter((a) => a.status === "new" && !dropN.includes(a)).map((a) => inboxRef("news", articleKey(a))),
    ]);
    const before = inbox.entries.length;
    pruneInbox(inbox, stillNew, cfg.adopt_window_days, now);
    if (inbox.entries.length !== before) saveInbox(inbox);
    if (dropP.length) {
      dismissPapers(dropP);
      savePapersFile(PAPERS_JSON, papersFile.papers.filter((p) => !dropP.includes(p)));
    }
    if (dropN.length) {
      dismissNews(dropN);
      saveArticlesFile(ARTICLES_JSON, articles.filter((a) => !dropN.includes(a)));
    }
  }
  return { papers: dropP.length, news: dropN.length };
}

async function main() {
  loadEnv();
  const cfg = JSON.parse(fs.readFileSync(configPath("candidates.json"), "utf8")) as Config;
  const posted = loadPosted();
  const date = todayJST();

  const delivery = deliveryOf(cfg);

  if (clearOnly) {
    const c = clearLocal(cfg);
    console.log(`${date} 手元の未処理を外した: 論文 ${c.papers} 本・ニュース ${c.news} 本${dryRun ? "（dry-run）" : ""}`);
    return;
  }

  // 週 1 回。朝に失敗したときのため昼・夕方にも起動するが、送れていれば何もしない
  if (!args.has("--force") && posted.lastRun && Date.parse(date) - Date.parse(posted.lastRun) < cfg.min_days_between_runs * 86400_000) {
    console.log(`${date} 今週は ${posted.lastRun} に送り済み`);
    return;
  }

  // Discord に送った候補の 👍 を読む。受信箱（app）に切り替えたあとも、Discord に送った分は期限まで読む
  const windowStart = Date.now() - cfg.adopt_window_days * 86400_000;
  const openOnDiscord = posted.entries.some((e) => !e.adoptedAt && Date.parse(e.postedAt) >= windowStart);
  const adopted = delivery === "discord" || openOnDiscord ? await pickUpReactions(posted, cfg) : { papers: 0, news: 0 };
  savePosted(posted);

  // ニュースは追加の機能。切っていれば集めず、候補にもしない（docs/library-design.md §2）
  const modules = loadModules();
  let collectFailed = false;
  if (!args.has("--no-collect") && !dryRun) {
    // 検索語がまだ無いまま集めると、何も集まらずに失敗したように見えるので、先に言う
    if (!hasPaperQueries(loadPapersConfig())) {
      console.error("論文の検索語がまだありません。画面の「設定 → 研究テーマ」で、研究テーマと論文の検索語を書いてから動かしてください");
      process.exit(1);
    }
    if (!run("papers:collect")) collectFailed = true;
    if (modules.news && !run("news:collect")) collectFailed = true;
  }

  // 途中で落ちて昼に再実行したとき、送り済みのものを二度送らない
  const sent = new Set(posted.entries.map((e) => `${e.kind}:${e.id}`));
  // 受信箱に入っている候補は選び直さない（同じ候補が二度入らないように）
  const inbox = loadInbox();
  const inInbox = activeRefs(inbox, cfg.adopt_window_days, new Date());
  const guard = loadGuardrails();
  const papers = loadPapersFile(PAPERS_JSON)
    .papers.filter((p) => p.status === "new" && p.source !== "manual" && !isBlocklisted(p, guard) && !sent.has(`paper:${p.id}`) && !inInbox.has(inboxRef("paper", paperKey(p))))
    .sort(byPriority)
    .slice(0, cfg.max_papers);
  const news = (modules.news ? loadArticlesFile().articles : [])
    .filter((a) => a.status === "new" && !sent.has(`news:${a.id}`) && !inInbox.has(inboxRef("news", articleKey(a))))
    .sort((a, b) => (b.priorityScore ?? 0) - (a.priorityScore ?? 0))
    .slice(0, cfg.max_news);

  if (delivery === "app") {
    const added = addToInbox(
      inbox,
      [...papers.map((p) => ({ kind: "paper" as const, key: paperKey(p), id: p.id, title: p.title })), ...news.map((a) => ({ kind: "news" as const, key: articleKey(a), id: a.id, title: a.title }))],
      new Date(),
    );
    if (!dryRun) saveInbox(inbox);
    for (const p of papers) console.log(`- [paper] ${p.title}`);
    for (const a of news) console.log(`- [news] ${a.title}`);
    return finish(cfg, posted, date, collectFailed, adopted, { papers: papers.length, news: news.length }, `受信箱に入れた（${added} 件。${cfg.adopt_window_days} 日のうちに画面で採用・却下する）`);
  }

  const webhook = process.env.RESEARCH_CANDIDATES_WEBHOOK_URL;
  if (!dryRun && !webhook) throw new Error("RESEARCH_CANDIDATES_WEBHOOK_URL が .env に無い（Discord に送らず画面で選ぶなら、candidates.json の delivery を \"app\" にする）");

  const header = {
    content: [
      `🔎 **今週の研究候補**（${date}）　論文 ${papers.length} 本・ニュース ${news.length} 本`,
      `読みたいものに ${cfg.adopt_emoji} を付けると、来週の実行で研究アプリの「採用」に入る（${cfg.adopt_window_days} 日以内）。`,
      adopted.papers + adopted.news ? `先週までの ${cfg.adopt_emoji}: 論文 ${adopted.papers} 本・ニュース ${adopted.news} 本を「採用」に入れた。` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  };
  if (dryRun) console.log(header.content);
  else if (papers.length + news.length) await post(webhook!, header);

  const items: { kind: Entry["kind"]; rec: Paper | NewsArticle }[] = [
    ...papers.map((rec) => ({ kind: "paper" as const, rec })),
    ...news.map((rec) => ({ kind: "news" as const, rec })),
  ];
  for (const { kind, rec } of items) {
    const embed = kind === "paper" ? await paperEmbed(rec as Paper, cfg) : await newsEmbed(rec as NewsArticle, cfg);
    if (dryRun) {
      console.log(`- [${kind}] ${embed.title}\n  ${embed.description.split("\n").join("\n  ")}`);
      continue;
    }
    const msg = await post(webhook!, { embeds: [embed] });
    // 途中で落ちても、送れた分は取り込みの対象に残るよう 1 通ごとに記録する
    posted.entries.push({ kind, id: rec.id, title: rec.title, messageId: msg.id, channelId: msg.channel_id, postedAt: new Date().toISOString(), adoptedAt: null, record: rec });
    savePosted(posted);
    await sleep(1200);
  }

  return finish(cfg, posted, date, collectFailed, adopted, { papers: papers.length, news: news.length }, "送信");
}

/** 手元の未処理を外し、書き出しとつながりの図を作り直して、今週の実行を記録する */
function finish(
  cfg: Config,
  posted: Posted,
  date: string,
  collectFailed: boolean,
  adopted: { papers: number; news: number },
  delivered: { papers: number; news: number },
  verb: string,
) {
  const cleared = clearLocal(cfg);
  if (!dryRun) {
    run("papers:export");
    // 👍 で採用が増えたら「つながり」の図も更新する（新しく入った論文の分だけ OpenAlex に問い合わせる）
    run("papers:network");
    // 収集に失敗して何も届けられなかった週は、届け済みにしない（昼・夕方の起動で取り直す）
    if (collectFailed && delivered.papers + delivered.news === 0) {
      console.error("収集に失敗し、届ける候補もなかった。次の起動で取り直す");
    } else {
      posted.lastRun = date;
    }
    savePosted(posted);
  }
  console.log(
    `${date} ${verb}: 論文 ${delivered.papers}・ニュース ${delivered.news} / 採用に入れた: 論文 ${adopted.papers}・ニュース ${adopted.news} / 手元から外した: 論文 ${cleared.papers}・ニュース ${cleared.news}${dryRun ? "（dry-run）" : ""}`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

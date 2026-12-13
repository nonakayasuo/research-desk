/**
 * 見本のデータ（examples/demo/）を作り直す（docs/gui-design.md §2.5）。
 * 論文・ニュース・受信箱・つながりの図・SNS のデータセットと分析を、すべて架空の中身で作る。
 * 実在の論文・記事・投稿・アカウントは使わない（DOI は例示用の 10.5555、URL は example.org）。
 *
 *   bun scripts/make-demo.ts            # examples/demo/ に書く
 *   bun scripts/make-demo.ts <フォルダ>  # 別の場所に書く
 *
 * 毎回同じ中身になるよう、乱数は種を固定し、日時は DEMO_NOW を基準にする。
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");
const OUT = path.resolve(process.argv[2] ?? path.join(ROOT, "examples", "demo"));
const DEMO_NOW = new Date("2026-12-01T09:00:00+09:00");
const DAY = 86400_000;
const at = (daysAgo: number, hours = 0) => new Date(DEMO_NOW.getTime() - daysAgo * DAY + hours * 3600_000).toISOString();

// 書く先をデータの置き場所にしてから、各パッケージを読み込む（パスは読み込んだときに決まる）
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.RESEARCH_DESK_DATA = OUT;
process.env.RESEARCH_DESK_SETTINGS = path.join(OUT, ".unused-settings.json");

let seed = 20261201;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];

// ---------- 設定 ----------
const configDir = path.join(OUT, "config");
// 雛形（中立）に、書き方の例のテーマ（作者のテーマ：気候変動と偽情報）を重ねる。見本では全部の機能を見せる
fs.cpSync(path.join(ROOT, "examples", "config"), configDir, { recursive: true });
fs.cpSync(path.join(ROOT, "examples", "themes", "climate-misinformation"), configDir, { recursive: true });
fs.writeFileSync(path.join(configDir, "modules.json"), `${JSON.stringify({ news: true, sns: true }, null, 2)}\n`);
const cand = JSON.parse(fs.readFileSync(path.join(configDir, "candidates.json"), "utf8"));
cand.delivery = "app";
fs.writeFileSync(path.join(configDir, "candidates.json"), `${JSON.stringify(cand, null, 2)}\n`);

const { savePapersFile } = await import("../packages/papers/src/store/merge.ts");
const { PAPERS_JSON, NETWORK_JSON } = await import("../packages/papers/src/paths.ts");
const { buildGraph, networkTargets } = await import("../packages/papers/src/network/graph.ts");
const { saveLibrary } = await import("../packages/papers/src/store/collections.ts");
const { saveArticlesFile } = await import("../packages/news/src/store.ts");
const { ARTICLES_JSON } = await import("../packages/news/src/paths.ts");
const { addToInbox, saveInbox } = await import("../packages/candidates/src/inbox.ts");
const { paperKey } = await import("../packages/papers/src/store/merge.ts");
const { articleKey } = await import("../packages/news/src/store.ts");

// ---------- 論文 ----------
type Status = "new" | "queued" | "reviewed" | "rejected";
const PAPER_SEEDS: { cat: string; title: string; ja: string }[] = [
  { cat: "climate-misinformation", title: "Tracing a Fictional Climate Rumor Across Three Example Platforms", ja: "架空の気候のうわさが、3 つの例のプラットフォームをどう渡ったかをたどる" },
  { cat: "climate-misinformation", title: "Correction Timing and Belief Updating: A Simulated Survey Experiment", ja: "訂正の時機と信念の更新：模擬の調査実験" },
  { cat: "climate-misinformation", title: "Prebunking Messages in an Imaginary Coastal Town", ja: "架空の海辺の町での事前の反証（プレバンキング）" },
  { cat: "climate-misinformation", title: "Who Shares Doubt? Network Positions in a Synthetic Climate Debate", ja: "疑いを広めるのは誰か：合成した気候論争でのネットワーク上の位置" },
  { cat: "climate-misinformation", title: "Example Corpus of Misleading Weather Headlines, 2020–2025", ja: "誤解を招く天気の見出しの例示コーパス（2020〜2025）" },
  { cat: "climate-misinformation", title: "Fact-Check Reach in a Toy Model of News Feeds", ja: "ニュースフィードの玩具モデルでのファクトチェックの届き方" },
  { cat: "css-misinformation", title: "Agent-Based Diffusion of Claims with Bounded Attention", ja: "注意が限られたエージェントによる主張の拡散モデル" },
  { cat: "css-misinformation", title: "Measuring Echo Chambers with Synthetic Repost Graphs", ja: "合成したリポストのグラフでエコーチェンバーを測る" },
  { cat: "css-misinformation", title: "Topic Models for Short Posts: A Didactic Comparison", ja: "短い投稿のトピックモデル：教材としての比較" },
  { cat: "css-misinformation", title: "Large Language Models as Annotators of Fictional Social Media Data", ja: "架空の SNS データの注釈者としての大規模言語モデル" },
  { cat: "css-misinformation", title: "Structural Virality in Small Example Cascades", ja: "小さな例のカスケードでの構造的バイラリティ" },
  { cat: "css-misinformation", title: "Sampling Bias When Search Is the Only Door", ja: "検索しか入口がないときの標本の偏り" },
  { cat: "climate-affect", title: "Psychological Distance and an Imagined Flood", ja: "心理的距離と、想像上の洪水" },
  { cat: "climate-affect", title: "Numbers Versus Stories in a Mock Donation Task", ja: "模擬の寄付課題での数字と物語" },
  { cat: "climate-affect", title: "Hope, Fear, and Attention: A Classroom Replication Exercise", ja: "希望・恐れ・注意：授業での追試の演習" },
  { cat: "climate-affect", title: "Identifiable Victims in Example Heatwave Coverage", ja: "例の熱波報道での「特定できる犠牲者」" },
  { cat: "climate-affect", title: "Compassion Fade Under Repeated Exposure: Simulated Data", ja: "繰り返し触れたときの共感の減衰：模擬データ" },
  { cat: "climate-affect", title: "Local Framing of Global Warming in a Fictional Prefecture", ja: "架空の県での地球温暖化のローカルな枠付け" },
  { cat: "climate-media", title: "How Example Newsrooms Cover Carbon Pricing", ja: "例の編集部は炭素の価格づけをどう報じるか" },
  { cat: "climate-media", title: "Visual Metaphors in Synthetic Climate Headlines", ja: "合成した気候の見出しの視覚的な比喩" },
  { cat: "climate-media", title: "Weather Presenters as Climate Communicators: A Thought Experiment", ja: "気候を伝える人としての天気予報士：思考実験" },
  { cat: "climate-media", title: "Comment Sections Under Climate Stories: An Illustrative Coding Scheme", ja: "気候の記事のコメント欄：説明のためのコーディング表" },
  { cat: "climate-media", title: "Balance as Bias Revisited with Toy Data", ja: "玩具データで見直す「両論併記という偏り」" },
  { cat: "climate-media", title: "Podcasts and Climate Literacy: A Hypothetical Panel", ja: "ポッドキャストと気候リテラシー：仮想のパネル調査" },
];
const STATUSES: Status[] = ["new", "new", "queued", "reviewed", "queued", "new", "reviewed", "queued", "rejected", "new", "queued", "reviewed"];
const VENUES = ["Journal of Example Studies", "Proceedings of the Demo Conference", "Annals of Fictional Communication", "Review of Illustrative Methods"];
const SURNAMES = ["Example", "Sample", "Placeholder", "Demo", "Fiction", "Mock", "Specimen", "Model"];
const GIVEN = ["Alex", "Kei", "Robin", "Sam", "Yu", "Noa", "Jo", "Ren"];
const INSTS = [
  { id: "I9000001", name: "Example University", country: "JP" },
  { id: "I9000002", name: "Institute of Demo Studies", country: "US" },
  { id: "I9000003", name: "Fictional College", country: "GB" },
];
const author = () => `${pick(GIVEN)} ${pick(SURNAMES)}`;

const papers = PAPER_SEEDS.map((s, i) => {
  const status = STATUSES[i % STATUSES.length];
  const authors = [author(), author(), author()].slice(0, 1 + (i % 3));
  return {
    id: `demo-paper-${i + 1}`,
    category: s.cat,
    year: 2019 + (i % 7),
    title: s.title,
    authors: authors.join(", "),
    url: `https://example.org/papers/${i + 1}`,
    doi: `10.5555/demo.${i + 1}`,
    abstract: `This is a fictional abstract written for the research desk demo. It describes "${s.title}" so that every screen has something to show. No real study, author, or result is implied.`,
    abstractJa: `research desk の見本のために書いた架空の要旨です。「${s.ja}」という設定で、画面を埋めるためだけに置いています。実在の研究・著者・結果ではありません。`,
    source: "openalex" as const,
    status,
    readAt: status === "reviewed" ? at(3 + i) : null,
    collectedAt: at(10 + i),
    memo: status === "reviewed" ? "見本のメモ：研究の問いとの関係を一言で書いておく。" : null,
    extra: [],
    venue: VENUES[i % VENUES.length],
    citedByCount: Math.floor(rand() * 120),
    fwci: Math.round(rand() * 300) / 100,
    journalCitedness: Math.round(rand() * 500) / 100,
    priorityScore: 30 + Math.floor(rand() * 60),
    authorsList: authors,
  };
});
savePapersFile(PAPERS_JSON, papers.map(({ authorsList: _a, ...p }) => p) as never);

// ---------- コレクションとタグ（papers/library.json） ----------
// ID は決まった値にする（見本は作り直しても同じ中身にする）
const COLLECTIONS = [
  { id: "c-demo-thesis", name: "修士論文の先行研究" },
  { id: "c-demo-methods", name: "方法の参考" },
];
const TAGS = ["要再読", "データあり", "理論", "授業で紹介"];
const items: Record<string, { collections: string[]; tags: string[] }> = {};
papers
  .filter((p) => p.status === "queued" || p.status === "reviewed")
  .forEach((p, i) => {
    items[p.id] = {
      collections: [COLLECTIONS[0].id, ...(i % 3 === 0 ? [COLLECTIONS[1].id] : [])].slice(i % 4 === 3 ? 1 : 0),
      tags: [TAGS[i % TAGS.length], ...(i % 2 === 0 ? [TAGS[(i + 1) % TAGS.length]] : [])],
    };
  });
saveLibrary({ schemaVersion: 1, collections: COLLECTIONS, items });

// ---------- つながりの図 ----------
const ROOTS = ["W9900001", "W9900002", "W9900003"];
const works = new Map<string, unknown>();
const chosen = papers.filter((p) => p.status === "queued" || p.status === "reviewed");
chosen.forEach((p, i) => {
  const others = chosen.filter((q) => q !== p && rand() < 0.25).map((q) => `W91${q.id.split("-").pop()!.padStart(5, "0")}`);
  const refs = [...others, ...ROOTS.filter(() => rand() < 0.6)];
  works.set(p.id, {
    id: `W91${p.id.split("-").pop()!.padStart(5, "0")}`,
    title: p.title,
    year: p.year,
    venue: p.venue,
    citedBy: p.citedByCount,
    authors: p.authorsList.map((name, k) => ({ id: `A9${i}${k}`, name, institutions: [INSTS[(i + k) % INSTS.length]] })),
    refs,
    // 架空のトピック（OpenAlex の分類の形だけ借りる）
    topic: [
      { id: "T9901", name: "Misinformation and Its Correction", subfield: "Communication", field: "Social Sciences" },
      { id: "T9902", name: "Social Media and Political Talk", subfield: "Sociology and Political Science", field: "Social Sciences" },
      { id: "T9903", name: "Text Analysis Methods", subfield: "Artificial Intelligence", field: "Computer Science" },
    ][i % 3],
  });
});
const rootMeta = new Map(
  ROOTS.map((id, i) => [id, { id, title: ["A Classic Fictional Study of Rumors", "Foundations of Imaginary Network Science", "An Invented Theory of Climate Attitudes"][i], year: 1995 + i * 5, firstAuthor: ["Archetype", "Prototype", "Exemplar"][i], institution: INSTS[i].name }]),
);
const targets = networkTargets(chosen as never, works as never);
const graph = buildGraph(targets, works as never, rootMeta, { minShared: 2, minRoot: 2 }, DEMO_NOW);
fs.writeFileSync(NETWORK_JSON, `${JSON.stringify(graph, null, 1)}\n`);

// ---------- ニュース ----------
const NEWS_SEEDS = [
  "架空の市、猛暑日の記録を更新　専門家「心が追いつかない」",
  "例示新聞の調査：気候変動の誤情報、SNS で拡散",
  "見本の大学が脱炭素の行動変容を研究",
  "架空の町の洪水、うわさの訂正が遅れた理由",
  "Example Times: Why climate facts fail to move readers",
  "Demo Daily: A fictional study of heatwave coverage",
  "模擬の世論調査、温暖化への関心が二極化",
  "架空のファクトチェック団体、気候の誤情報を検証",
  "Example Weekly: Prebunking campaign in an imaginary city",
  "見本の放送局、天気予報で気候変動を解説",
  "架空の研究所：共感の壁を越える伝え方",
  "Demo Post: Agent-based models of rumor spread",
  "例示の自治体、脱炭素の住民説明会",
  "架空の SNS で「気候は周期」の投稿が拡散",
  "Example Review: Climate podcasts and public understanding",
  "見本の学会、気候コミュニケーションの分科会",
  "架空の新聞社、気候報道の指針を公表",
  "Demo Tribune: Comment sections under climate stories",
];
const NEWS_STATUS: Status[] = ["new", "queued", "new", "reviewed", "queued", "new", "rejected", "queued", "new", "reviewed"];
const articles = NEWS_SEEDS.map((title, i) => {
  const en = /^[A-Z]/.test(title);
  const status = NEWS_STATUS[i % NEWS_STATUS.length];
  return {
    id: `demo-news-${i + 1}`,
    title,
    url: `https://example.org/news/${i + 1}`,
    googleUrl: null,
    sourceName: en ? pick(["Example Times", "Demo Daily", "Demo Post"]) : pick(["架空新聞", "例示新聞", "見本通信"]),
    sourceDomain: "example.org",
    feed: "outlet:demo",
    lang: en ? ("en" as const) : ("ja" as const),
    category: i % 3 === 0 ? "css-misinformation" : "climate-media",
    matchedQueries: [],
    publishedAt: at(1 + i * 0.7),
    collectedAt: at(i * 0.7),
    snippet: "research desk の見本のための架空の記事です。実在の報道ではありません。",
    status,
    readAt: status === "reviewed" ? at(i * 0.5) : null,
    memo: status === "reviewed" ? "見本のメモ：記事のどこが研究の問いに関係するか。" : null,
  };
});
saveArticlesFile(ARTICLES_JSON, articles as never);

// ---------- 受信箱 ----------
const inbox = { schemaVersion: 1 as const, entries: [] };
addToInbox(
  inbox,
  [
    ...papers.filter((p) => p.status === "new").map((p) => ({ kind: "paper" as const, key: paperKey(p as never), id: p.id, title: p.title })),
    ...articles.filter((a) => a.status === "new").map((a) => ({ kind: "news" as const, key: articleKey(a as never), id: a.id, title: a.title })),
  ],
  new Date(DEMO_NOW.getTime() - 2 * DAY),
);
saveInbox(inbox);

// ---------- SNS ----------
const { parseConfig } = await import("../packages/sns/src/config.ts");
const { keywordPlan } = await import("../packages/sns/src/plan.ts");
const { collect } = await import("../packages/sns/src/collect.ts");
const { analyzeAndSave } = await import("../packages/sns/src/analysis/store.ts");
type FetchedPost = import("../packages/sns/src/types.ts").FetchedPost;
type FetchedEngagement = import("../packages/sns/src/types.ts").FetchedEngagement;

const cfg = parseConfig({});
const accounts = Array.from({ length: 36 }, (_, i) => ({ id: `did:plc:demo${String(i + 1).padStart(3, "0")}`, handle: `demo-user-${i + 1}.example` }));
const PHRASES = [
  "気候変動のニュース、今日も暑い",
  "脱炭素って結局どういうこと？",
  "この記事、気候変動の伝え方がわかりやすい",
  "猛暑と気候変動の関係を調べてみた",
  "気候変動はデマだという投稿を見たけど、出典がない",
  "脱炭素の取り組み、地元でも始まった",
  "ファクトチェックの記事を共有します",
  "気候変動の話になると、つい他人事に感じてしまう",
];
let n = 0;
const mkPost = (a: (typeof accounts)[number], hoursAgo: number, over: Partial<FetchedPost> = {}): FetchedPost => {
  n++;
  return {
    platform: "bluesky",
    kind: "post",
    id: `at://${a.id}/app.bsky.feed.post/demo${n}`,
    url: `https://example.org/sns/${a.handle}/${n}`,
    authorId: a.id,
    authorHandle: a.handle,
    authorName: null,
    text: `${pick(PHRASES)}（見本の架空の投稿 ${n}）`,
    createdAt: new Date(DEMO_NOW.getTime() - hoursAgo * 3600_000).toISOString(),
    lang: "ja",
    metrics: { reposts: 0, likes: Math.floor(rand() * 30), replies: 0, quotes: 0, views: null },
    refs: [],
    links: [],
    ...over,
  };
};
// 二つの輪（0〜17 と 18〜35）。輪の中ではよく反応し合い、輪をまたぐ反応は少ない
const group = (i: number) => (i < 18 ? 0 : 1);
const seeds = accounts.filter((_, i) => i % 3 === 0).map((a, i) => mkPost(a, 6 + i * 9));
const expansions = new Map<string, { posts: FetchedPost[]; engagements: FetchedEngagement[] }>();
for (const s of seeds) {
  const si = accounts.findIndex((a) => a.id === s.authorId);
  const posts: FetchedPost[] = [];
  const engagements: FetchedEngagement[] = [];
  for (const [j, a] of accounts.entries()) {
    if (a.id === s.authorId) continue;
    const same = group(j) === group(si);
    const r = rand();
    if (r < (same ? 0.25 : 0.03)) engagements.push({ platform: "bluesky", type: "repost", actorId: a.id, actorHandle: a.handle, targetId: s.id, targetAuthorId: s.authorId, createdAt: null });
    else if (r < (same ? 0.33 : 0.05)) posts.push(mkPost(a, 3, { refs: [{ type: "reply", targetId: s.id, targetAuthorId: s.authorId }] }));
    else if (r < (same ? 0.37 : 0.06)) posts.push(mkPost(a, 2, { refs: [{ type: "quote", targetId: s.id, targetAuthorId: s.authorId }] }));
  }
  s.metrics.reposts = engagements.length;
  s.metrics.replies = posts.filter((p) => p.refs[0].type === "reply").length;
  s.metrics.quotes = posts.filter((p) => p.refs[0].type === "quote").length;
  expansions.set(s.id, { posts, engagements });
}
const adapter = {
  platform: "bluesky" as const,
  lookupBatchSize: 25,
  available: () => ({ ok: true as const }),
  describe: () => "見本（架空の投稿）",
  async search(q: { since: string }) {
    return { posts: seeds, truncated: null, effective: { since: q.since, until: DEMO_NOW.toISOString() } };
  },
  async expand(p: FetchedPost) {
    return { ...(expansions.get(p.id) ?? { posts: [], engagements: [] }), truncated: false };
  },
  async lookup(ids: string[]) {
    return { found: [], missing: [], unknown: ids };
  },
};
const plan = keywordPlan("気候変動", cfg, { now: DEMO_NOW });
const { dataset } = await collect(plan, cfg, { platforms: ["bluesky"], expandTop: seeds.length, expandLimit: 100, pauseMs: 0, now: () => DEMO_NOW, log: () => {} }, [adapter as never]);
await analyzeAndSave(dataset.meta.id, DEMO_NOW);

// 保存の時刻も DEMO_NOW にそろえる（作り直しても同じ中身になるように）
for (const f of [PAPERS_JSON, ARTICLES_JSON]) {
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  j.updatedAt = DEMO_NOW.toISOString();
  fs.writeFileSync(f, `${JSON.stringify(j, null, 2)}\n`);
}
// 収集の回の ID（ランダム）も、出てきた順の決まった名前に置き換える
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const runIds = new Map<string, string>();
const snsDir = path.join(OUT, "sns", "data", dataset.meta.id);
const files = ["meta.json", ...fs.readdirSync(snsDir).filter((f) => f !== "meta.json").sort()];
for (const f of files) {
  const file = path.join(snsDir, f);
  const text = fs.readFileSync(file, "utf8").replace(UUID, (u) => {
    if (!runIds.has(u)) runIds.set(u, `demo-run-${runIds.size + 1}`);
    return runIds.get(u)!;
  });
  fs.writeFileSync(file, text);
}
fs.rmSync(process.env.RESEARCH_DESK_SETTINGS!, { force: true });
console.log(`見本のデータを書きました: ${OUT}`);
console.log(`  論文 ${papers.length}・記事 ${articles.length}・受信箱 ${inbox.entries.length}・つながり 論文 ${graph.papers.length}／線 ${graph.links.length}・SNS ${dataset.meta.id}（投稿 ${dataset.posts.length}・反応 ${dataset.engagements.length}）`);

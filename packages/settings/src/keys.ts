// 設定の画面に出す鍵の一覧と、「試す」の中身（docs/gui-design.md §2.3）。
// 試すときは、その鍵で一回だけ問い合わせる。投稿を送る・お金がかかる問い合わせはしない。

import { keyWhere, type KeyWhere } from "./env-file.js";

export type KeyField = { name: string; label: string; secret: boolean; placeholder?: string };

export type Service = {
  id: string;
  label: string;
  /** 何に使うか。必須か任意か */
  purpose: string;
  optional: boolean;
  howto: string;
  fields: KeyField[];
  /** 試せないときの理由（X は問い合わせにも料金がかかる） */
  noTest?: string;
};

export const SERVICES: Service[] = [
  {
    id: "openalex",
    label: "OpenAlex",
    purpose: "論文の収集。無くても集められます（共有の無料枠を使うので、混んでいると遅くなります）",
    optional: true,
    howto: "https://help.openalex.org/api/authentication/",
    fields: [{ name: "OPENALEX_API_KEY", label: "API キー", secret: true }],
  },
  {
    id: "semanticscholar",
    label: "Semantic Scholar",
    purpose: "論文の収集で Semantic Scholar を入れたとき。無くても集められますが、共有の枠が混んでいると断られることがあります",
    optional: true,
    howto: "https://www.semanticscholar.org/product/api#api-key-form",
    fields: [{ name: "SEMANTIC_SCHOLAR_API_KEY", label: "API キー", secret: true }],
  },
  {
    id: "ncbi",
    label: "PubMed（NCBI）",
    purpose: "論文の収集で PubMed を入れたとき。無くても集められます（鍵があると速く問い合わせられます）",
    optional: true,
    howto: "https://support.nlm.nih.gov/kbArticle/?pn=KA-05317",
    fields: [{ name: "NCBI_API_KEY", label: "API キー", secret: true }],
  },
  {
    id: "workers-ai",
    label: "Cloudflare Workers AI",
    purpose: "要旨の和訳と、候補の日本語の紹介（既定のモデル @cf/… を使うとき）。無ければ和訳と紹介をしません",
    optional: true,
    howto: "https://developers.cloudflare.com/workers-ai/get-started/rest-api/",
    fields: [
      { name: "CLOUDFLARE_ACCOUNT_ID", label: "アカウント ID", secret: false },
      { name: "CLOUDFLARE_API_TOKEN", label: "API トークン（Workers AI の権限）", secret: true },
    ],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    purpose: "Jev（関連度判定の検証・SNS の分類）と、OpenRouter のモデル名（anthropic/… など）で和訳・紹介をするとき",
    optional: true,
    howto: "https://openrouter.ai/keys",
    fields: [{ name: "OPENROUTER_API_KEY", label: "API キー", secret: true, placeholder: "sk-or-…" }],
  },
  {
    id: "discord-webhook",
    label: "Discord（候補の送り先）",
    purpose: "候補を Discord のチャンネルに送るときだけ。送り先チャンネルの「連携サービス → ウェブフック」で作った URL",
    optional: true,
    howto: "https://support.discord.com/hc/ja/articles/228383668",
    fields: [{ name: "RESEARCH_CANDIDATES_WEBHOOK_URL", label: "Webhook の URL", secret: true, placeholder: "https://discord.com/api/webhooks/…" }],
  },
  {
    id: "discord-bot",
    label: "Discord（👍 を読む Bot）",
    purpose: "Discord に送った候補の 👍 を読むときだけ。Bot をサーバーに招待し、送り先チャンネルの「メッセージ履歴を読む」を許可します",
    optional: true,
    howto: "https://discord.com/developers/applications",
    fields: [{ name: "DISCORD_BOT_TOKEN", label: "Bot のトークン", secret: true }],
  },
  {
    id: "bluesky",
    label: "Bluesky",
    purpose: "SNS の投稿の検索を深く取るとき。無くても検索はできます（1 回 100 件まで）。アプリパスワードを使い、ふだんのパスワードは入れません",
    optional: true,
    howto: "https://bsky.app/settings/app-passwords",
    fields: [
      { name: "BLUESKY_HANDLE", label: "ハンドル", secret: false, placeholder: "example.bsky.social" },
      { name: "BLUESKY_APP_PASSWORD", label: "アプリパスワード", secret: true, placeholder: "xxxx-xxxx-xxxx-xxxx" },
    ],
  },
  {
    id: "x",
    label: "X",
    purpose: "X の投稿の検索（有料）。鍵に加えて、研究テーマの SNS で X を有効にしたときだけ使います",
    optional: true,
    howto: "https://developer.x.com/",
    fields: [{ name: "X_BEARER_TOKEN", label: "Bearer トークン", secret: true }],
    noTest: "X は問い合わせ 1 回にも料金がかかるので、ここでは試しません",
  },
];

export function service(id: string): Service | null {
  return SERVICES.find((s) => s.id === id) ?? null;
}

export type FieldStatus = { name: string; where: KeyWhere };

export function serviceStatus(s: Service): FieldStatus[] {
  return s.fields.map((f) => ({ name: f.name, where: keyWhere(f.name) }));
}

export type TestResult = { ok: boolean; message: string };

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT = 15_000;

async function call(fetchFn: Fetch, url: string, init: RequestInit = {}): Promise<Response> {
  return fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) });
}

function verdict(res: Response, okMessage: string): TestResult {
  if (res.ok) return { ok: true, message: okMessage };
  if (res.status === 401 || res.status === 403) return { ok: false, message: `鍵が違うか、期限が切れています（${res.status}）` };
  if (res.status === 404) return { ok: false, message: "見つかりません。URL か鍵を確かめてください（404）" };
  if (res.status === 429) return { ok: false, message: "問い合わせの回数の上限に当たりました。時間をおいて試してください（429）" };
  return { ok: false, message: `うまくいきませんでした（${res.status}）` };
}

/**
 * values はその場で入れた値（入れていなければ .env の値を使う）。値は返さない
 */
export async function testService(id: string, values: Record<string, string | undefined>, fetchFn: Fetch = fetch): Promise<TestResult> {
  const s = service(id);
  if (!s) return { ok: false, message: "そのサービスはありません" };
  if (s.noTest) return { ok: false, message: s.noTest };
  const v = (name: string) => (values[name]?.trim() || process.env[name] || "").trim();
  const missing = s.fields.filter((f) => !v(f.name)).map((f) => f.label);
  if (missing.length) return { ok: false, message: `${missing.join("と")}が入っていません` };
  try {
    switch (id) {
      case "openalex":
        return verdict(await call(fetchFn, `https://api.openalex.org/works?per-page=1&api_key=${encodeURIComponent(v("OPENALEX_API_KEY"))}`), "使えます");
      case "semanticscholar":
        return verdict(await call(fetchFn, "https://api.semanticscholar.org/graph/v1/paper/search?query=test&limit=1&fields=title", { headers: { "x-api-key": v("SEMANTIC_SCHOLAR_API_KEY") } }), "使えます");
      case "ncbi":
        return verdict(await call(fetchFn, `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/einfo.fcgi?db=pubmed&retmode=json&api_key=${encodeURIComponent(v("NCBI_API_KEY"))}`), "使えます");
      case "workers-ai": {
        // モデルの一覧を 1 件だけ引く。推論はしないのでお金はかからない
        const account = encodeURIComponent(v("CLOUDFLARE_ACCOUNT_ID"));
        return verdict(
          await call(fetchFn, `https://api.cloudflare.com/client/v4/accounts/${account}/ai/models/search?per_page=1`, {
            headers: { Authorization: `Bearer ${v("CLOUDFLARE_API_TOKEN")}` },
          }),
          "使えます",
        );
      }
      case "openrouter":
        return verdict(await call(fetchFn, "https://openrouter.ai/api/v1/key", { headers: { Authorization: `Bearer ${v("OPENROUTER_API_KEY")}` } }), "使えます");
      case "discord-webhook": {
        const url = v("RESEARCH_CANDIDATES_WEBHOOK_URL");
        if (!/^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+$/.test(url)) return { ok: false, message: "Discord の Webhook の URL の形ではありません" };
        // GET は送り先の情報を返すだけで、チャンネルには何も送らない
        const res = await call(fetchFn, url);
        if (!res.ok) return verdict(res, "");
        const name = ((await res.json()) as { name?: string }).name;
        return { ok: true, message: name ? `使えます（Webhook「${name}」）` : "使えます" };
      }
      case "discord-bot": {
        const res = await call(fetchFn, "https://discord.com/api/v10/users/@me", { headers: { Authorization: `Bot ${v("DISCORD_BOT_TOKEN")}` } });
        if (!res.ok) return verdict(res, "");
        const name = ((await res.json()) as { username?: string }).username;
        return { ok: true, message: name ? `使えます（Bot「${name}」）` : "使えます" };
      }
      case "bluesky":
        return verdict(
          await call(fetchFn, "https://bsky.social/xrpc/com.atproto.server.createSession", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ identifier: v("BLUESKY_HANDLE"), password: v("BLUESKY_APP_PASSWORD") }),
          }),
          "ログインできました",
        );
    }
  } catch (e) {
    const name = (e as Error).name;
    if (name === "TimeoutError" || name === "AbortError") return { ok: false, message: "返事がありませんでした。時間をおいて試してください" };
    return { ok: false, message: "インターネットにつながりませんでした" };
  }
  return { ok: false, message: "試し方がありません" };
}

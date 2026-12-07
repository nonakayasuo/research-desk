/** 投稿本文から話題語・ハッシュタグ・リンク先ドメインを数える。辞書や形態素解析器は入れず Intl.Segmenter を使う（移植元から変えていない） */

export type TermCount = { term: string; count: number };

const JA_STOP = new Set(
  "これ それ あれ この その あの ここ そこ ため こと もの よう さん です ます でした ました して いる いた ある あっ なる なっ れる られる から まで など という といった ない なく よね ので のに けど でも そして また さらに について による により として 今日 本当 みんな 自分 私 僕 俺 人 的 感じ 思う 思い 思っ 言う 言っ 以降 以上 以下 今回 一方 考え 狙い".split(
    " ",
  ),
);

const EN_STOP = new Set(
  // 後半は媒体アカウントの定型文（Read more / Sign up / Written by …）で、話題を表さない
  "the a an and or of to in on for with is are was were be been being this that these those it its as at by from about not no but we you they i he she our your their them his her my me us rt amp via just like can will would could should do does did has have had so if than then there here what which who how why when all any more most very also into over after before new one read sign up written click link full story subscribe newsletter free today week latest".split(
    " ",
  ),
);

/** 短縮 URL のサービス。リンク先ドメインの集計から外す（本当の行き先が分からないため） */
export const SHORTENERS = new Set(["buff.ly", "bit.ly", "t.co", "ow.ly", "tinyurl.com", "dlvr.it", "ift.tt", "trib.al", "lnkd.in", "goo.gl", "amzn.to", "youtu.be"]);

const CJK = /[぀-ヿ㐀-鿿]/;
// https:// 付きの URL に加え、Bluesky の表示用に省略された「buff.ly/abc…」のような裸のドメインも本文から除く
const URL_RE = /https?:\/\/\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:ly|com|org|net|jp|io|co|uk|news|it|to|me|app)(?:\/\S*)?/gi;
const HASHTAG_RE = /#[\p{L}\p{N}_]+/gu;
/** @アカウント名。話題語ではないので除く（Bluesky は @name.bsky.social の形） */
const MENTION_RE = /@[\w.-]+/g;

const segmenters = {
  ja: new Intl.Segmenter("ja", { granularity: "word" }),
  en: new Intl.Segmenter("en", { granularity: "word" }),
};

/** 1投稿から話題語を取り出す（同じ語は1回だけ数える＝文書頻度にして、連投の影響を抑える） */
export function termsOf(text: string, exclude: Set<string>): string[] {
  const clean = text.replace(URL_RE, " ").replace(HASHTAG_RE, " ").replace(MENTION_RE, " ");
  const lang = CJK.test(clean) ? "ja" : "en";
  const out = new Set<string>();
  for (const seg of segmenters[lang].segment(clean)) {
    if (!seg.isWordLike) continue;
    const term = seg.segment.toLowerCase();
    if (term.length < 2 || /^\d+$/.test(term)) continue;
    if (JA_STOP.has(term) || EN_STOP.has(term) || exclude.has(term)) continue;
    // ひらがなだけの2〜3文字はほぼ助詞・活用語尾なので落とす
    if (/^[぀-ゟ]{2,3}$/.test(term)) continue;
    out.add(term);
  }
  return [...out];
}

/** 検索語そのものが上位を占めないよう、検索語を分割した語を除外リストにする */
export function excludeSet(queries: string[]): Set<string> {
  const set = new Set<string>();
  for (const q of queries) {
    const lang = CJK.test(q) ? "ja" : "en";
    for (const seg of segmenters[lang].segment(q)) {
      if (seg.isWordLike) set.add(seg.segment.toLowerCase());
    }
    set.add(q.toLowerCase());
  }
  return set;
}

export function hashtagsOf(text: string): string[] {
  return [...new Set((text.match(HASHTAG_RE) ?? []).map((t) => t.toLowerCase()))];
}

export function domainOf(link: string): string | null {
  try {
    return new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function topCounts(lists: string[][], n: number): TermCount[] {
  const counts = new Map<string, number>();
  for (const list of lists) for (const t of list) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([term, count]) => ({ term, count }));
}

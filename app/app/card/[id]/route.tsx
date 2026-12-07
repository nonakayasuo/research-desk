import { ImageResponse } from "next/og";
import { buildPapersState } from "@research-desk/papers/store/inbox";
import type { VenueTier } from "@research-desk/papers/validate/venue-tier";
import { cardContent, cardText, type CardContent, type CardLang } from "./content";
import { loadCardFonts } from "./fonts";

// brief の書き直しや判定の変更をすぐ反映するため、毎回描き直す
export const dynamic = "force-dynamic";

const WIDTH = 1200;
const HEIGHT = 675;

const INK = "#1a1814";
const INK2 = "#5c574f";
const INK3 = "#6e675d"; // 画面の ink3 と同じ（地の上で 4.5:1 以上）
const ACCENT = "#1d4f6f";
const BORDER = "#e2ddd4";

const TIER_STYLE: Record<VenueTier, { background: string; color: string; border: string }> = {
  preprint: { background: "#f6e9e5", color: "#8c3b3b", border: "#e7cfc8" },
  peer_reviewed: { background: "#fffefb", color: INK2, border: BORDER },
  notable: { background: ACCENT, color: "#ffffff", border: ACCENT },
};

/** 論文1本を、SNS やスライドにそのまま貼れる 16:9 の画像にする */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const lang: CardLang = new URL(req.url).searchParams.get("lang") === "en" ? "en" : "ja";

  const state = buildPapersState();
  const paper = state.papers.find((p) => p.id === id);
  if (!paper) return Response.json({ error: `paper not found: ${id}` }, { status: 404 });

  const content = cardContent(paper, lang);
  let fonts;
  try {
    fonts = await loadCardFonts(cardText(content));
  } catch (e) {
    return Response.json(
      { error: `日本語フォントを取得できませんでした。初回はネット接続が必要です（${(e as Error).message}）` },
      { status: 503 },
    );
  }

  return new ImageResponse(<Card c={content} />, { width: WIDTH, height: HEIGHT, fonts });
}

function Card({ c }: { c: CardContent }) {
  const tier = TIER_STYLE[c.tier];
  return (
    <div
      style={{
        width: WIDTH,
        height: HEIGHT,
        display: "flex",
        flexDirection: "column",
        padding: "44px 52px 36px",
        background: "#f4f1ec",
        color: INK,
        fontFamily: "Noto Sans JP",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div style={{ fontSize: 17, fontWeight: 700, letterSpacing: 3, color: ACCENT }}>{c.eyebrow}</div>
          <div
            style={{
              fontSize: 17,
              color: INK2,
              background: "#fffefb",
              border: `1px solid ${BORDER}`,
              borderRadius: 999,
              padding: "4px 14px",
            }}
          >
            {c.category}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div
            style={{
              fontSize: 17,
              fontWeight: 700,
              color: tier.color,
              background: tier.background,
              border: `1px solid ${tier.border}`,
              borderRadius: 999,
              padding: "5px 16px",
            }}
          >
            {c.tierLabel}
          </div>
          {c.year && <div style={{ fontSize: 24, fontWeight: 700, color: INK2 }}>{c.year}</div>}
        </div>
      </div>

      <div style={{ marginTop: 20, fontSize: 32, fontWeight: 700, lineHeight: 1.32 }}>{c.title}</div>

      <div style={{ display: "flex", gap: 20, marginTop: 24, flex: 1 }}>
        <Block label={c.studiedLabel} text={c.studied} highlight={false} lang={c.lang} />
        <Block label={c.foundLabel} text={c.found} highlight lang={c.lang} />
      </div>

      <div style={{ display: "flex", gap: 14, marginTop: 20 }}>
        {c.metrics.map((m, i) => (
          <div
            key={m.label}
            style={{
              display: "flex",
              flexDirection: "column",
              flex: i === 0 ? 2 : 1,
              background: "#fffefb",
              border: `1px solid ${BORDER}`,
              borderRadius: 14,
              padding: "10px 16px",
            }}
          >
            <div style={{ fontSize: 14, color: INK3 }}>{m.label}</div>
            <div style={{ fontSize: i === 0 ? 18 : 26, fontWeight: 700, color: i === 0 ? INK2 : ACCENT }}>{m.value}</div>
          </div>
        ))}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 16, fontSize: 15, color: INK3 }}>
        <div style={{ display: "flex", maxWidth: 900 }}>{c.footerLeft}</div>
        <div style={{ display: "flex" }}>{c.footerRight}</div>
      </div>
    </div>
  );
}

function Block({ label, text, highlight, lang }: { label: string; text: string; highlight: boolean; lang: CardLang }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        background: highlight ? "#e8f0f5" : "#fffefb",
        border: `1px solid ${highlight ? "#c5d9e6" : BORDER}`,
        borderLeft: highlight ? `6px solid ${ACCENT}` : `1px solid ${BORDER}`,
        borderRadius: 18,
        padding: "20px 24px",
      }}
    >
      <div style={{ fontSize: 17, fontWeight: 700, color: ACCENT }}>{label}</div>
      {/* 英語は1語が長く行数が増えるので、日本語より一回り小さくする */}
      <div style={{ marginTop: 10, fontSize: lang === "en" ? 21 : 23, lineHeight: lang === "en" ? 1.5 : 1.6, color: INK }}>
        {text}
      </div>
    </div>
  );
}

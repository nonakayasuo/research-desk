import { describe, expect, test } from "bun:test";
import { scoreRelevance } from "./relevance.js";

const MIN = 2;

describe("climate-affect", () => {
  test("分野が確定する語があれば、気候の言及が無くても基礎文献として拾う", () => {
    const r = scoreRelevance(
      "climate-affect",
      "If I look at the mass I will never act: Psychic numbing and genocide",
      "Research on the affective basis of decisions about large numbers of victims.",
      MIN,
    );
    expect(r.passed).toBe(true);
    expect(r.score).toBe(3);
  });

  test("compassion fade も気候抜きで拾う", () => {
    const r = scoreRelevance("climate-affect", "Compassion fade: affect and charity are greatest for a single child in need", null, MIN);
    expect(r.passed).toBe(true);
  });

  test("タイトルに気候があり感情語を含めば 3", () => {
    const r = scoreRelevance(
      "climate-affect",
      "The psychological distance of climate change",
      "We examine how framing affects risk perception.",
      MIN,
    );
    expect(r.score).toBe(3);
    expect(r.passed).toBe(true);
  });

  test("タイトルに無くても要旨で気候に 2 回触れていれば 2", () => {
    const r = scoreRelevance(
      "climate-affect",
      "Narrative persuasion and public engagement",
      "We test narrative framing about climate change. Support for climate policy increased.",
      MIN,
    );
    expect(r.score).toBe(2);
    expect(r.passed).toBe(true);
  });

  test("感情語があっても気候の論文でなければ落とす", () => {
    const r = scoreRelevance("climate-affect", "Empathy in clinical nursing practice", "A study of compassion among nurses.", MIN);
    expect(r.passed).toBe(false);
    expect(r.score).toBe(1);
  });

  test("感情語が無ければ 0", () => {
    const r = scoreRelevance("climate-affect", "Carbon capture efficiency in coal plants", "An engineering evaluation.", MIN);
    expect(r.passed).toBe(false);
    expect(r.score).toBe(0);
  });

  test("金融の『リスク認知』論文は落とす（感情語が 1 回だけ）", () => {
    const r = scoreRelevance(
      "climate-affect",
      "The Importance of Climate Risks for Institutional Investors",
      "According to our survey about climate risk perceptions, institutional investors believe climate risks have financial implications for their portfolio firms.",
      MIN,
    );
    expect(r.passed).toBe(false);
  });

  test("感情語が 1 回だけ紛れ込んだ別分野の論文は落とす", () => {
    const r = scoreRelevance(
      "climate-affect",
      "Climate, Science, and the FCC: Think Clearly, Choose Wisely, Act Swiftly",
      "Could a collider become the symbol of everything that must be abandoned to save the climate? The discussion stirred emotion among physicists.",
      MIN,
    );
    expect(r.passed).toBe(false);
  });

  test("タイトルに感情語が無くても、本文で 2 回以上なら拾う", () => {
    const r = scoreRelevance(
      "climate-affect",
      "AI-Generated Letters from the Future: A Randomized Test of Personalized Climate Communication",
      "We test whether narrative letters reduce psychological distance to climate change. The narrative framing shifted climate attitudes.",
      MIN,
    );
    expect(r.passed).toBe(true);
  });

  test("『political climate』は気候変動として数えない", () => {
    const r = scoreRelevance(
      "climate-affect",
      "Empathy and the political climate",
      "How the political climate shapes moral judgement.",
      MIN,
    );
    expect(r.passed).toBe(false);
  });
});

describe("climate-misinformation の取りこぼし対策", () => {
  test("気候 × 誤情報は従来どおり最高スコア", () => {
    const r = scoreRelevance("climate-misinformation", "Climate misinformation on social media", "The spread of climate disinformation.", MIN);
    expect(r).toEqual({ score: 3, passed: true });
  });

  test("気候に触れなくても、誤情報そのものを扱う研究は拾う", () => {
    // 機序と対抗手段の文献。「気候 かつ 誤情報」に限ると丸ごと落ちていた
    const r = scoreRelevance(
      "climate-misinformation",
      "Psychological inoculation improves resilience against misinformation on social media",
      "We test prebunking interventions.",
      MIN,
    );
    expect(r.passed).toBe(true);
    expect(r.score).toBe(2);
  });

  test("誤情報と名指さなくても、気候をめぐる言説なら拾う", () => {
    // Nature Climate Change の分極研究が score 0 で捨てられていた実例
    const r = scoreRelevance(
      "climate-misinformation",
      "Growing polarization around climate change on social media",
      "We analyse polarization over a decade of posts.",
      MIN,
    );
    expect(r).toEqual({ score: 3, passed: true });
  });

  test("気候にも誤情報にも触れなくても、情報環境の構造そのものは拾う", () => {
    const r = scoreRelevance("climate-misinformation", "The echo chamber effect on social media", "We study echo chambers across platforms.", MIN);
    expect(r.passed).toBe(true);
    expect(r.score).toBe(2);
  });

  test("infodemic のような語も誤情報として数える", () => {
    const r = scoreRelevance("climate-misinformation", "Managing the COVID-19 infodemic", "Responses to the infodemic online.", MIN);
    expect(r.passed).toBe(true);
  });

  test("どれにも当たらなければ落とす", () => {
    const r = scoreRelevance("climate-misinformation", "Carbon capture efficiency in coal plants", "An engineering evaluation.", MIN);
    expect(r).toEqual({ score: 0, passed: false });
  });

  test("『political climate』は気候として数えず、構造語も無ければ落とす", () => {
    const r = scoreRelevance("climate-misinformation", "Trust in the political climate", "How the political climate shapes judgement.", MIN);
    expect(r.passed).toBe(false);
  });
});

describe("css-misinformation の手法語彙", () => {
  test("大規模言語モデルを計算社会科学の手法として数える", () => {
    const r = scoreRelevance(
      "css-misinformation",
      "Using large language models to simulate survey respondents",
      "We evaluate large language models on social media data.",
      MIN,
    );
    expect(r.passed).toBe(true);
  });
});

describe("既存カテゴリを壊していない", () => {
  test("climate-misinformation はこれまで通り", () => {
    const r = scoreRelevance(
      "climate-misinformation",
      "Climate misinformation on social media",
      "We measure the spread of climate disinformation.",
      MIN,
    );
    expect(r.passed).toBe(true);
    expect(r.score).toBe(3);
  });

  test("規則の無いカテゴリは検索語そのものを絞り込みとみなして通す（2026-12 から。以前は落としていた）", () => {
    const r = scoreRelevance("unknown-category", "Psychic numbing and climate change", null, MIN);
    expect(r).toEqual({ score: MIN, passed: true });
  });
});

describe("設定で書く判定（categories.<id>.relevance）", () => {
  test("規則の無い独自の分類は、検索語に当たったものを全部通す", () => {
    const r = scoreRelevance("oncology", "Checkpoint inhibitors in melanoma", null, MIN);
    expect(r.passed).toBe(true);
  });
  test("groups は当たったグループの数が点数。min_groups 以上で通す", () => {
    const rule = { groups: [["cancer", "tumor"], ["immunotherapy", "checkpoint"]] };
    expect(scoreRelevance("oncology", "Tumor response to checkpoint blockade", null, MIN, rule)).toEqual({ score: 2, passed: true });
    expect(scoreRelevance("oncology", "Tumor growth in mice", null, MIN, rule)).toEqual({ score: 1, passed: false });
    expect(scoreRelevance("oncology", "Tumor growth in mice", null, MIN, { ...rule, min_groups: 1 }).passed).toBe(true);
  });
  test("preset は名前でプリセットを使う。無い名前は分かるように失敗する", () => {
    const r = scoreRelevance("x", "Climate misinformation on social media", null, MIN, { preset: "climate-misinformation" });
    expect(r.passed).toBe(true);
    expect(() => scoreRelevance("x", "t", null, MIN, { preset: "nope" })).toThrow("nope");
  });
});

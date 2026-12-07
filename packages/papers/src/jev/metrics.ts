// 二値の正解ラベルに対する判定の良し悪し。件数が少ないので、しきい値に依らない AUC も併せて見る。

export type Confusion = { tp: number; fp: number; tn: number; fn: number };

export type BinaryMetrics = Confusion & {
  n: number;
  accuracy: number | null;
  precision: number | null;
  recall: number | null;
  f1: number | null;
};

const ratio = (a: number, b: number): number | null => (b === 0 ? null : a / b);

export function binaryMetrics(pairs: Array<{ label: boolean; predicted: boolean }>): BinaryMetrics {
  const c: Confusion = { tp: 0, fp: 0, tn: 0, fn: 0 };
  for (const { label, predicted } of pairs) {
    if (label && predicted) c.tp++;
    else if (!label && predicted) c.fp++;
    else if (!label && !predicted) c.tn++;
    else c.fn++;
  }
  const precision = ratio(c.tp, c.tp + c.fp);
  const recall = ratio(c.tp, c.tp + c.fn);
  const f1 =
    precision === null || recall === null || precision + recall === 0
      ? null
      : (2 * precision * recall) / (precision + recall);
  return { ...c, n: pairs.length, accuracy: ratio(c.tp + c.tn, pairs.length), precision, recall, f1 };
}

/**
 * ROC AUC（関連ありの論文を、関連なしの論文より上に並べられる確率）。
 * 同点は 0.5 と数える（Mann–Whitney U）。片方のラベルしか無いときは求まらないので null。
 */
export function rocAuc(pairs: Array<{ label: boolean; score: number }>): number | null {
  const pos = pairs.filter((p) => p.label).map((p) => p.score);
  const neg = pairs.filter((p) => !p.label).map((p) => p.score);
  if (pos.length === 0 || neg.length === 0) return null;
  let wins = 0;
  for (const p of pos) {
    for (const n of neg) {
      if (p > n) wins += 1;
      else if (p === n) wins += 0.5;
    }
  }
  return wins / (pos.length * neg.length);
}

// ---- 確信度を使う指標（gotalab「jev を業務に入れるまでにやること」の主指標と補助指標） ----

export type ProbPair = { label: boolean; p: number };

export type Coverage = {
  target: number;
  /** 人の確認なしで任せられる件数（確信度の高い順に並べた上位 k 件） */
  k: number;
  n: number;
  coverage: number | null;
  /** 任せた k 件の正解率 */
  accuracy: number | null;
  /** 任せる境目の確信度。これ以上のものを任せる */
  minConfidence: number | null;
};

/**
 * 目標正解率を保ったまま任せられる割合。確信度の高い順に任せていって、上位 k 件の正解率が目標以上になる最大の k を取る。
 * 正解率が高くても確信度が当てにならなければ 0 に近くなる。選択式の問いにも使えるよう、当たり外れと確信度だけを受け取る
 */
export function coverageByConfidence(items: Array<{ correct: boolean; confidence: number }>, target: number): Coverage {
  const sorted = [...items].sort((a, b) => b.confidence - a.confidence);
  let best = { k: 0, accuracy: null as number | null, minConfidence: null as number | null };
  let correct = 0;
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].correct) correct++;
    const k = i + 1;
    // 同じ確信度の途中では切れない（閾値で任せるので、同点はまとめて任せるか任せないか）
    if (k < sorted.length && sorted[k].confidence === sorted[i].confidence) continue;
    if (correct / k >= target) best = { k, accuracy: correct / k, minConfidence: sorted[i].confidence };
  }
  return { target, n: items.length, coverage: ratio(best.k, items.length), ...best };
}

/** はい／いいえの問い。P ≥ 0.5 を「はい」とし、確信度は max(P, 1−P) */
export function coverageAtAccuracy(pairs: ProbPair[], target: number): Coverage {
  return coverageByConfidence(
    pairs.map((x) => ({ correct: x.p >= 0.5 === x.label, confidence: Math.max(x.p, 1 - x.p) })),
    target,
  );
}

/** Brier スコア（確率と正解 0/1 の二乗誤差の平均）。小さいほど良い。常に 0.5 と答えると 0.25 */
export function brierScore(pairs: ProbPair[]): number | null {
  if (pairs.length === 0) return null;
  return pairs.reduce((s, x) => s + (x.p - (x.label ? 1 : 0)) ** 2, 0) / pairs.length;
}

/**
 * ECE（P(はい) と、実際に「はい」だった割合のずれ）。確率を等幅の区間に分け、件数で重み付けして平均する。
 * 件数が少ないので区間は 5 つにしている。0 に近いほど確率をそのまま信じてよい
 */
export function expectedCalibrationError(pairs: ProbPair[], bins = 5): number | null {
  if (pairs.length === 0) return null;
  const buckets = Array.from({ length: bins }, () => ({ n: 0, p: 0, pos: 0 }));
  for (const x of pairs) {
    const b = buckets[Math.min(bins - 1, Math.floor(x.p * bins))];
    b.n++;
    b.p += x.p;
    if (x.label) b.pos++;
  }
  return buckets.reduce((s, b) => (b.n === 0 ? s : s + (b.n / pairs.length) * Math.abs(b.p / b.n - b.pos / b.n)), 0);
}

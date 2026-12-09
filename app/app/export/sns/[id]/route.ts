import { loadPublicSummary } from "@research-desk/sns/analysis/store";
import { summaryCsv } from "@research-desk/sns/public/csv";
import { download, stamp } from "../../download";

export const dynamic = "force-dynamic";

/** SNS のデータセットの集計（PublicSummary だけ。本文・ハンドルは入らない）を CSV で */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  let summary;
  try {
    summary = loadPublicSummary(decodeURIComponent(id));
  } catch {
    // ID の形が正しくない（パスの外を指す など）
    summary = null;
  }
  if (!summary) return new Response("集計が見つかりません。分析し直してから書き出してください", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  // アカウント起点は ID に @handle を含むので、ファイル名にも使わない
  const name = summary.datasetId ? `sns-${summary.datasetId}` : "sns-account";
  return download(summaryCsv(summary), `research-desk-${name}-${stamp()}.csv`, "text/csv; charset=utf-8");
}

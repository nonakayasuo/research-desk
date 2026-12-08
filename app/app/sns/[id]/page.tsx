import { analysisForView, captureKey, frameworksForView, metricInfo } from "@research-desk/sns/view";
import { notFound } from "next/navigation";
import { SnsDataset } from "../SnsDataset";

export const dynamic = "force-dynamic";

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export default async function SnsDatasetPage({ params }: { params: Promise<{ id: string }> }) {
  const id = decode((await params).id);
  let view: ReturnType<typeof analysisForView> = null;
  try {
    view = analysisForView(id);
  } catch {
    // ID の形が違う（パスの検証で弾かれた）ものも「無い」とする
    notFound();
  }
  if (!view) notFound();
  const { analysis } = view;
  return (
    <SnsDataset
      analysis={analysis}
      version={view.version}
      saved={view.saved}
      metrics={metricInfo()}
      frameworks={frameworksForView()}
      captureHref={`/sns/capture/${captureKey(id)}`}
      articleHref={view.articleId ? `/news?tab=all&id=${encodeURIComponent(view.articleId)}` : null}
    />
  );
}

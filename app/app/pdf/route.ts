import fs from "node:fs";
import path from "node:path";
import { loadLibrary } from "@research-desk/papers/store/collections";
import { pdfOf } from "@research-desk/papers/store/pdf";

// 論文に結び付けた手元の PDF を開く（docs/library-design.md §3）。/pdf?id=<論文の ID>
// 返すのは papers/library.json で結び付けたファイルだけ（どのファイルでも読める口にしない）。
// 画面は手元（127.0.0.1）だけで開ける（middleware.ts）
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const file = id ? pdfOf(loadLibrary(), id) : null;
  if (!file) return text(404, "この論文には PDF を結び付けていません");
  if (path.extname(file).toLowerCase() !== ".pdf") return text(400, "PDF のファイルではありません");
  let body: Buffer;
  try {
    body = await fs.promises.readFile(file);
  } catch {
    return text(404, `PDF が見つかりません（動かしたか消したかもしれません）：${file}`);
  }
  const name = path.basename(file);
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${name.replace(/[^\w.-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function text(status: number, message: string): Response {
  return new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

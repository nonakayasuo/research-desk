// 書き出し（docs/gui-design.md §2.6）の共通。ファイル名は英数字の名前と、UTF-8 の名前（filename*、RFC 6266）の両方を付ける

export type Scope = "adopted" | "all";

export function scopeOf(req: Request): Scope {
  return new URL(req.url).searchParams.get("scope") === "all" ? "all" : "adopted";
}

/** 手元の日付（YYYYMMDD） */
export function stamp(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}`;
}

export function download(body: string, filename: string, type: string): Response {
  return new Response(body, {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `attachment; filename="${filename.replace(/[^\w.-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

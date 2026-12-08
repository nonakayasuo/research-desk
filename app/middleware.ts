import { NextResponse, type NextRequest } from "next/server";

// この画面は手元（127.0.0.1）だけで使う。ほかの名前を名乗るアクセスは断る。
// 悪いサイトが自分の名前を手元の住所に向けて（DNS リバインディング）、画面の操作（仕事の起動など）をさせないため
const LOCAL = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;

export function middleware(req: NextRequest) {
  const host = req.headers.get("host") ?? "";
  if (!LOCAL.test(host)) return new NextResponse("この画面は、このパソコンの中（127.0.0.1）からだけ開けます", { status: 403 });
  return NextResponse.next();
}

export const config = { matcher: "/:path*" };
